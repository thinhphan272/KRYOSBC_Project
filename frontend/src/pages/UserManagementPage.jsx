import React, { useState, useEffect } from 'react';
import {
  UserCheck,
  Search,
  Repeat,
  Plus,
  Truck,
  ShieldCheck,
  Layers,
  Database,
  ShoppingCart,
  ChevronLeft,
  ChevronRight,
  ArrowUpRight,
} from '../components/MomentumIcons';
import CustomSelect from '../components/common/CustomSelect';
import { fetchAllRoles } from '../services/api';

function formatRoleName(role) {
  const r = (typeof role === 'object' ? role?.roleName : role) || 'CONSUMER';
  return String(r).replace(/^ROLE_/, '');
}

export default function UserManagementPage({
  userFilterRole,
  setUserFilterRole,
  userSearchQuery,
  setUserSearchQuery,
  enterpriseUsersList = [],
  setSelectedUserDetail,
  loadEnterpriseUsers,
  newEnterpriseRole,
  setNewEnterpriseRole,
  newEnterpriseUsername,
  setNewEnterpriseUsername,
  newEnterprisePassword,
  setNewEnterprisePassword,
  newEnterpriseFullName,
  setNewEnterpriseFullName,
  newEnterprisePhone,
  setNewEnterprisePhone,
  newEnterpriseIdentityCard,
  setNewEnterpriseIdentityCard,
  newEnterpriseAssignedEntity,
  setNewEnterpriseAssignedEntity,
  newEnterpriseNotes,
  setNewEnterpriseNotes,
  newEnterpriseDept,
  setNewEnterpriseDept,
  handleCreateEnterpriseUser,
}) {
  const [currentPage, setCurrentPage] = useState(1);
  const [createFormError, setCreateFormError] = useState('');
  const [isCreatingUser, setIsCreatingUser] = useState(false);
  const [apiRoles, setApiRoles] = useState([]);
  const USERS_PER_PAGE = 12;

  useEffect(() => {
    fetchAllRoles()
      .then((roles) => {
        if (Array.isArray(roles)) setApiRoles(roles);
      })
      .catch(() => { });
  }, []);

  const roleFilterOptions = React.useMemo(() => {
    const base = [{ value: 'ALL', label: 'Tất cả vai trò' }];
    const dynamic = apiRoles.map((r) => ({
      value: r.roleName,
      label: r.description ? `${r.description} (${r.roleName})` : r.roleName,
    }));
    return [...base, ...dynamic];
  }, [apiRoles]);

  const createRoleOptions = React.useMemo(() => {
    return apiRoles
      .filter((r) => r.roleName !== 'CONSUMER')
      .map((r) => ({
        value: r.roleName,
        label: r.description ? `${r.description} (${r.roleName})` : r.roleName,
      }));
  }, [apiRoles]);

  const CARD =
    'rounded-xl border border-slate-200/90 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F171A]';

  // Lọc danh sách tài khoản theo Vai trò và Từ khóa tìm kiếm
  const filteredUsers = React.useMemo(() => {
    return enterpriseUsersList.filter((u) => {
      const roleStr = formatRoleName(u.role?.roleName || u.role);
      if (userFilterRole !== 'ALL' && roleStr !== userFilterRole) {
        return false;
      }
      if (!userSearchQuery) return true;
      const q = userSearchQuery.toLowerCase();
      return (
        u.username?.toLowerCase().includes(q) ||
        u.fullName?.toLowerCase().includes(q) ||
        u.phone?.toLowerCase().includes(q) ||
        u.assignedEntity?.toLowerCase().includes(q)
      );
    });
  }, [enterpriseUsersList, userFilterRole, userSearchQuery]);

  // Đặt lại trang về 1 khi bộ lọc thay đổi
  useEffect(() => {
    setCurrentPage(1);
  }, [userFilterRole, userSearchQuery, enterpriseUsersList.length]);

  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / USERS_PER_PAGE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedUsers = filteredUsers.slice(
    (safePage - 1) * USERS_PER_PAGE,
    safePage * USERS_PER_PAGE
  );

  // Kiểm tra trùng tên đăng nhập trực tiếp trước khi gửi lên Server
  const onSubmitNewUser = async (e) => {
    e.preventDefault();
    if (isCreatingUser) return;
    setCreateFormError('');
    const uname = (newEnterpriseUsername || '').trim();
    if (!uname) {
      setCreateFormError('Vui lòng nhập tên đăng nhập!');
      return;
    }
    const isDuplicate = enterpriseUsersList.some(
      (u) => u.username && u.username.toLowerCase() === uname.toLowerCase()
    );
    if (isDuplicate) {
      setCreateFormError(`Tài khoản "${uname}" đã tồn tại trên hệ thống, vui lòng chọn tên đăng nhập khác!`);
      return;
    }
    setIsCreatingUser(true);
    try {
      const ok = await handleCreateEnterpriseUser(e);
      if (ok === false) {
        setCreateFormError('Không thể tạo tài khoản, vui lòng kiểm tra lại dữ liệu!');
      }
    } catch (err) {
      setCreateFormError(err?.response?.data?.message || err?.message || 'Lỗi tạo tài khoản mới.');
    } finally {
      setIsCreatingUser(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
            Cấp phát tài khoản doanh nghiệp
          </h2>
          <p className="text-xs text-neutral-400 mt-0.5">
            Phân quyền khép kín từng khâu chuỗi lạnh & Quản trị danh sách nhân sự
          </p>
        </div>
        <div className="flex items-center gap-2">
          <CustomSelect
            value={userFilterRole}
            onChange={(val) => setUserFilterRole(val)}
            options={roleFilterOptions}
            size="sm"
            align="right"
          />
          <button
            type="button"
            onClick={loadEnterpriseUsers}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200/90 bg-white dark:border-slate-800 dark:bg-[#0F171A] text-xs font-bold hover:text-[#134E4A] dark:text-[#5EEAD4] shadow-sm transition-all cursor-pointer"
          >
            <Repeat size={13} /> Làm mới danh sách
          </button>
        </div>
      </div>

      {/* 1. DANH SÁCH TÀI KHOẢN DOANH NGHIỆP (NẰM PHÍA TRÊN, DẠNG THẺ 3 CỘT GIỐNG LÔ HÀNG, TỐI ĐA 12 TÀI KHOẢN/TRANG) */}
      <div className={`${CARD} space-y-5`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200/90 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#134E4A]/10 dark:bg-[#1B6B5C]/10 text-[#134E4A] dark:text-[#5EEAD4]">
              <UserCheck size={20} />
            </span>
            <div>
              <h3 className="text-base font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
                Danh sách tài khoản doanh nghiệp ({filteredUsers.length})
              </h3>
              <p className="text-xs text-neutral-400 mt-0.5">
                Hiển thị {paginatedUsers.length} / {filteredUsers.length} tài khoản &bull; Trang {safePage} / {totalPages}
              </p>
            </div>
          </div>

          <div className="relative w-full sm:w-72">
            <input
              type="text"
              value={userSearchQuery}
              onChange={(e) => setUserSearchQuery(e.target.value)}
              placeholder="Tìm username, họ tên, SĐT, đơn vị..."
              className="w-full rounded-lg border border-slate-200/90 bg-slate-50 pl-9 pr-3 py-2 text-xs focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40] dark:border-slate-800 dark:bg-white/[0.02]"
            />
            <Search size={14} className="absolute left-3 top-2.5 text-neutral-400" />
          </div>
        </div>

        {/* Lưới 3 Thẻ 1 Hàng (Grid 3 Cột) */}
        {paginatedUsers.length === 0 ? (
          <div className="py-12 text-center text-xs font-semibold text-neutral-400">
            Không tìm thấy tài khoản nào phù hợp với bộ lọc hiện tại.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {paginatedUsers.map((u) => {
              const roleCode = formatRoleName(u.role?.roleName || u.role);
              return (
                <div
                  key={u.userId || u.id || u.username}
                  onClick={() => setSelectedUserDetail(u)}
                  className="group relative p-5 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0F171A] hover:border-[#134E4A] dark:border-[#2E6F40] dark:hover:border-[#134E4A] dark:border-[#2E6F40] hover:shadow-lg hover:-translate-y-0.5 transition-all cursor-pointer flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-2.5">
                      <span className="font-mono text-xs font-bold text-[#134E4A] dark:text-[#5EEAD4] bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 px-2.5 py-0.5 rounded-md">
                        @{u.username}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10.5px] font-bold ${
                          u.isActive
                            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                            : 'bg-red-500/10 text-red-500'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            u.isActive ? 'bg-emerald-500 animate-pulse' : 'bg-red-500'
                          }`}
                        />
                        {u.isActive ? 'Đang hoạt động' : 'Đã khóa'}
                      </span>
                    </div>

                    <h4 className="text-base font-bold text-[#1A1A1A] dark:text-[#F5F5F5] group-hover:text-[#134E4A] dark:text-[#5EEAD4] transition-colors line-clamp-1">
                      {u.fullName || u.username}
                    </h4>

                    <div className="mt-2 space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-neutral-400">Vai trò:</span>
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-[#134E4A]/10 dark:bg-[#1B6B5C]/10 text-[#134E4A] dark:text-[#5EEAD4]">
                          {roleCode}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-neutral-400">Đơn vị / Xe:</span>
                        <span className="font-mono font-bold text-neutral-700 dark:text-neutral-200 truncate max-w-[170px]">
                          {u.assignedEntity || u.department || '—'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-neutral-400">Điện thoại:</span>
                        <span className="font-mono text-neutral-500 dark:text-neutral-400">
                          {u.phone || '—'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 pt-3 border-t border-slate-200/90 dark:border-slate-800 flex items-center justify-between text-xs font-bold text-[#134E4A] dark:text-[#5EEAD4]">
                    <span>Xem & chỉnh sửa hồ sơ</span>
                    <ArrowUpRight
                      size={14}
                      className="group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Thanh phân trang tài khoản (Tối đa 12 tài khoản / 1 trang) */}
        {totalPages > 1 && (
          <div className="pt-4 border-t border-slate-200/90 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
            <div className="text-xs text-neutral-500 dark:text-neutral-400">
              Đang hiển thị tài khoản thứ <strong>{(safePage - 1) * USERS_PER_PAGE + 1}</strong> đến{' '}
              <strong>{Math.min(safePage * USERS_PER_PAGE, filteredUsers.length)}</strong> trong tổng số{' '}
              <strong>{filteredUsers.length}</strong> tài khoản
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={safePage <= 1}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0F171A] text-xs font-bold text-[#1A1A1A] dark:text-[#F5F5F5] hover:border-[#134E4A] dark:border-[#2E6F40] hover:text-[#134E4A] dark:text-[#5EEAD4] disabled:opacity-40 disabled:pointer-events-none transition-all cursor-pointer"
              >
                <ChevronLeft size={14} /> Trang trước
              </button>
              {Array.from({ length: totalPages }, (_, i) => i + 1).map((pageNum) => (
                <button
                  key={pageNum}
                  type="button"
                  onClick={() => setCurrentPage(pageNum)}
                  className={`w-9 h-9 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    pageNum === safePage
                      ? 'bg-[#134E4A] dark:bg-[#1B6B5C] text-white shadow-md shadow-slate-900/10'
                      : 'border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0F171A] text-neutral-600 dark:text-neutral-300 hover:border-[#134E4A] dark:border-[#2E6F40]'
                  }`}
                >
                  {pageNum}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={safePage >= totalPages}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0F171A] text-xs font-bold text-[#1A1A1A] dark:text-[#F5F5F5] hover:border-[#134E4A] dark:border-[#2E6F40] hover:text-[#134E4A] dark:text-[#5EEAD4] disabled:opacity-40 disabled:pointer-events-none transition-all cursor-pointer"
              >
                Trang tiếp theo <ChevronRight size={14} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 2. FORM CẤP PHÁT TÀI KHOẢN MỚI (NẰM PHÍA DƯỚI, KHÔNG TỰ ĐIỀN SẴN DỮ LIỆU) */}
      <div className={`${CARD} space-y-5`}>
        <div className="flex items-center gap-2.5 pb-3 border-b border-slate-200/90 dark:border-slate-800">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#134E4A]/10 dark:bg-[#1B6B5C]/10 text-[#134E4A] dark:text-[#5EEAD4]">
            <Plus size={18} />
          </span>
          <div>
            <h3 className="text-base font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
              Cấp phát tài khoản mới
            </h3>
            <p className="text-[11px] text-neutral-400">
              Khởi tạo tài khoản nhân sự mới theo từng vai trò trong chuỗi cung ứng
            </p>
          </div>
        </div>

        {createFormError && (
          <div className="p-3.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs font-bold text-red-600 dark:text-red-400">
            ⚠️ {createFormError}
          </div>
        )}

        <form onSubmit={onSubmitNewUser} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="text-[11px] font-bold text-neutral-400 block mb-1.5">
                Vai trò công tác *
              </label>
              <CustomSelect
                value={newEnterpriseRole}
                onChange={(val) => {
                  setNewEnterpriseRole(val);
                  if (setNewEnterpriseDept) setNewEnterpriseDept('');
                  if (setNewEnterpriseAssignedEntity) setNewEnterpriseAssignedEntity('');
                }}
                options={createRoleOptions}
                className="w-full justify-between"
                popoverClassName="w-full"
              />
            </div>

            <div>
              <label className="text-[11px] font-bold text-neutral-400 block mb-1.5">
                Tên đăng nhập *
              </label>
              <input
                type="text"
                required
                value={newEnterpriseUsername}
                onChange={(e) => {
                  setNewEnterpriseUsername(e.target.value);
                  if (createFormError) setCreateFormError('');
                }}
                placeholder="Nhập tên đăng nhập..."
                className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-2.5 text-xs font-mono focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40] dark:border-slate-800 dark:bg-white/[0.02]"
              />
            </div>

            <div>
              <label className="text-[11px] font-bold text-neutral-400 block mb-1.5">
                Mật khẩu khởi tạo *
              </label>
              <input
                type="password"
                required
                value={newEnterprisePassword}
                onChange={(e) => setNewEnterprisePassword(e.target.value)}
                placeholder="Nhập mật khẩu khởi tạo..."
                className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-2.5 text-xs font-mono focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40] dark:border-slate-800 dark:bg-white/[0.02]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="text-[11px] font-bold text-neutral-400 block mb-1.5">
                Họ và tên cán bộ *
              </label>
              <input
                type="text"
                required
                value={newEnterpriseFullName}
                onChange={(e) => setNewEnterpriseFullName(e.target.value)}
                placeholder="Nhập họ và tên..."
                className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-2.5 text-xs focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40] dark:border-slate-800 dark:bg-white/[0.02]"
              />
            </div>

            <div>
              <label className="text-[11px] font-bold text-neutral-400 block mb-1.5">
                Số điện thoại
              </label>
              <input
                type="text"
                value={newEnterprisePhone}
                onChange={(e) => setNewEnterprisePhone(e.target.value)}
                placeholder="Nhập số điện thoại..."
                className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-2.5 text-xs font-mono focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40] dark:border-slate-800 dark:bg-white/[0.02]"
              />
            </div>

            <div>
              <label className="text-[11px] font-bold text-neutral-400 block mb-1.5">
                Số căn cước (CCCD)
              </label>
              <input
                type="text"
                value={newEnterpriseIdentityCard}
                onChange={(e) => setNewEnterpriseIdentityCard(e.target.value)}
                placeholder="Nhập số CCCD..."
                className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-2.5 text-xs font-mono focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40] dark:border-slate-800 dark:bg-white/[0.02]"
              />
            </div>
          </div>

          {/* Trường Động Tùy Theo Vai Trò (Để trống hoàn toàn ban đầu, không tự điền sẵn biển số) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-3.5 rounded-lg bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 border border-[#134E4A]/15 dark:border-[#2E6F40]/15 space-y-2">
              <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-[#134E4A] dark:text-[#5EEAD4] flex items-center gap-1.5">
                {newEnterpriseRole === 'LOGISTICS_DRIVER' && (
                  <>
                    <Truck size={13} /> Thông tin phương tiện vận chuyển
                  </>
                )}
                {newEnterpriseRole === 'PRODUCER' && (
                  <>
                    <Layers size={13} /> Nông trại xuất xứ
                  </>
                )}
                {newEnterpriseRole === 'QC_INSPECTOR' && (
                  <>
                    <ShieldCheck size={13} /> Đơn vị kiểm định KCS
                  </>
                )}
                {newEnterpriseRole === 'SHELF_OPERATOR' && (
                  <>
                    <Database size={13} /> Quầy kệ phụ trách
                  </>
                )}
                {newEnterpriseRole === 'CASHIER' && (
                  <>
                    <ShoppingCart size={13} /> Quầy thu ngân POS
                  </>
                )}
                {newEnterpriseRole === 'ADMIN' && (
                  <>
                    <ShieldCheck size={13} /> Phân ban quản trị
                  </>
                )}
              </span>
              <div>
                <label className="text-[10.5px] font-bold text-neutral-400 block mb-1">
                  {newEnterpriseRole === 'LOGISTICS_DRIVER' && 'Biển số xe điều khiển'}
                  {newEnterpriseRole === 'PRODUCER' && 'Tên nông trại / Mã VietGAP'}
                  {newEnterpriseRole === 'QC_INSPECTOR' && 'Trạm / Cổng KCS tiếp nhận'}
                  {newEnterpriseRole === 'SHELF_OPERATOR' && 'Khu vực kệ hàng phân phối'}
                  {newEnterpriseRole === 'CASHIER' && 'Mã quầy POS thanh toán'}
                  {newEnterpriseRole === 'ADMIN' && 'Phòng công nghệ / Hạ tầng'}
                </label>
                <input
                  type="text"
                  value={newEnterpriseAssignedEntity}
                  onChange={(e) => setNewEnterpriseAssignedEntity(e.target.value)}
                  placeholder={
                    newEnterpriseRole === 'LOGISTICS_DRIVER'
                      ? 'Nhập biển số xe...'
                      : newEnterpriseRole === 'PRODUCER'
                      ? 'Nhập tên nông trại...'
                      : 'Nhập đơn vị phụ trách...'
                  }
                  className="w-full rounded-xl border border-slate-200/90 bg-white p-2.5 text-xs font-mono focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40] dark:border-slate-800 dark:bg-[#0F171A]"
                />
              </div>
            </div>

            <div>
              <label className="text-[11px] font-bold text-neutral-400 block mb-1.5">
                Phòng ban / Bộ phận
              </label>
              <input
                type="text"
                value={newEnterpriseDept || ''}
                onChange={(e) => setNewEnterpriseDept && setNewEnterpriseDept(e.target.value)}
                placeholder="Logistics, KCS, Nông trại..."
                className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-2.5 text-xs focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40] dark:border-slate-800 dark:bg-white/[0.02] mb-3"
              />
              <label className="text-[11px] font-bold text-neutral-400 block mb-1.5">
                Ghi chú vận hành
              </label>
              <textarea
                rows={3}
                value={newEnterpriseNotes}
                onChange={(e) => setNewEnterpriseNotes(e.target.value)}
                placeholder="Nhập ghi chú thêm về điều kiện vận hành (nếu có)..."
                className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-2.5 text-xs focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40] dark:border-slate-800 dark:bg-white/[0.02]"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={isCreatingUser}
            className="w-full rounded-lg bg-[#134E4A] dark:bg-[#1B6B5C] p-3.5 text-xs font-extrabold text-white shadow-[0_8px_20px_rgba(19, 78, 74,0.30)] hover:brightness-105 transition-all uppercase tracking-wider cursor-pointer disabled:opacity-50"
          >
            {isCreatingUser ? 'Đang tạo tài khoản...' : 'Cấp phát tài khoản mới'}
          </button>
        </form>
      </div>
    </div>
  );
}
