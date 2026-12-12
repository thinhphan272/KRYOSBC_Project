import React from 'react';
import {
  KryosBCMark,
  ChevronLeft,
  ChevronRight,
  Sun,
  Moon,
  UserCheck,
  Power,
} from '../MomentumIcons';

const GROUP_BREAK_BEFORE = new Set(['qc', 'users']);

export default function Sidebar({
  isSidebarCollapsed,
  setIsSidebarCollapsed,
  activeTab,
  setActiveTab,
  navItems = [],
  currentUser,
  setShowUserProfileModal,
  systemOnline = true,
  isDark = false,
  handleToggleTheme,
  handleLogout,
}) {
  const displayName = currentUser?.fullName || currentUser?.username || 'Người dùng';
  const initials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(-2)
    .map((w) => w[0])
    .join('')
    .toUpperCase() || 'U';

  const statusLabel = !systemOnline ? 'Offline' : 'Live';

  return (
    <aside
      className={`hidden lg:flex shrink-0 flex-col overflow-hidden border-r border-slate-900/[0.07] dark:border-white/[0.08] bg-white/75 dark:bg-[#0B1215]/80 backdrop-blur-xl transition-all duration-300 ease-in-out ${
        isSidebarCollapsed ? 'w-[72px]' : 'w-[248px]'
      }`}
    >
      {/* Top KryosBC Brand Header + Collapse Control */}
      <div
        className={`flex items-center border-b border-slate-900/[0.06] dark:border-white/[0.07] ${
          isSidebarCollapsed ? 'justify-center px-2 py-4' : 'justify-between px-5 py-4'
        }`}
      >
        {!isSidebarCollapsed ? (
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[#0F2933] via-[#134E4A] to-[#2E6F40] text-white shadow-sm ring-1 ring-white/10">
              <KryosBCMark size={18} />
            </span>
            <p className="font-heading text-[16px] font-bold tracking-[0.04em] uppercase bg-gradient-to-r from-[#0F2933] via-[#134E4A] to-[#2E6F40] dark:from-[#E2F5EF] dark:via-[#6EE7B7] dark:to-[#34D399] bg-clip-text text-transparent truncate">
              KRYOSBC
            </p>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setIsSidebarCollapsed(false)}
            title="Mở rộng thanh điều hướng"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-900/5 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white transition-colors cursor-pointer"
          >
            <ChevronRight size={17} />
          </button>
        )}

        {!isSidebarCollapsed && (
          <button
            type="button"
            onClick={() => setIsSidebarCollapsed(true)}
            title="Thu gọn thanh điều hướng"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-slate-900/5 hover:text-slate-900 dark:hover:bg-white/10 dark:hover:text-white transition-colors cursor-pointer"
          >
            <ChevronLeft size={16} />
          </button>
        )}
      </div>

      {/* Grouped Navigation Links (Icon + Label Side-by-Side) */}
      <nav className={`flex-1 overflow-y-auto py-3.5 ${isSidebarCollapsed ? 'px-2 space-y-1.5' : 'px-3.5 space-y-1'}`}>
        {navItems.map((item, idx) => {
          const active = activeTab === item.id;
          const Icon = item.icon;
          const showDivider =
            idx > 0 &&
            (GROUP_BREAK_BEFORE.has(item.id) ||
              (navItems.length <= 4 && idx === 1));

          return (
            <React.Fragment key={item.id}>
              {showDivider && (
                <div
                  className={`border-t border-slate-900/[0.06] dark:border-white/[0.07] ${
                    isSidebarCollapsed ? 'my-2.5 mx-2' : 'my-2.5 mx-1.5'
                  }`}
                />
              )}
              <button
                type="button"
                onClick={() => setActiveTab(item.id)}
                title={isSidebarCollapsed ? item.label : undefined}
                className={`group flex w-full items-center rounded-lg text-[13.5px] transition-all cursor-pointer ${
                  isSidebarCollapsed ? 'justify-center p-1.5' : 'gap-3 px-2.5 py-2.5'
                } ${
                  active
                    ? 'bg-gradient-to-r from-[#134E4A]/[0.11] via-[#2E6F40]/[0.06] to-transparent text-slate-900 font-semibold dark:from-[#1B6B5C]/25 dark:via-[#2E6F40]/10 dark:to-transparent dark:text-white'
                    : 'text-slate-600 font-medium hover:bg-slate-900/[0.04] hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/[0.05] dark:hover:text-slate-100'
                }`}
              >
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-all ${
                    active
                      ? 'bg-gradient-to-br from-[#0F2933] via-[#134E4A] to-[#2E6F40] text-white shadow-sm'
                      : 'text-slate-500 group-hover:text-slate-800 dark:text-slate-400 dark:group-hover:text-slate-200'
                  }`}
                >
                  <Icon size={16} />
                </span>

                {!isSidebarCollapsed && (
                  <>
                    <span className="truncate">{item.label}</span>
                    {item.badge !== undefined && (
                      <span
                        className={`ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-semibold whitespace-nowrap ${
                          active
                            ? 'bg-white/85 text-[#134E4A] dark:bg-white/10 dark:text-[#6EE7B7]'
                            : 'bg-slate-900/[0.05] text-slate-600 dark:bg-white/[0.07] dark:text-slate-300'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </>
                )}
              </button>
            </React.Fragment>
          );
        })}
      </nav>

      {/* Bottom Dock */}
      <div className="mt-auto border-t border-slate-900/[0.06] dark:border-white/[0.07] bg-slate-900/[0.03] dark:bg-white/[0.02]">
        {!isSidebarCollapsed ? (
          <div className="flex items-center justify-between gap-2 px-4 pt-3 pb-2.5 border-b border-slate-900/[0.05] dark:border-white/[0.06]">
            <div
              title={systemOnline ? 'Kết nối hệ thống ổn định' : 'Mất kết nối máy chủ'}
              className="inline-flex h-7 px-2.5 items-center gap-1.5 rounded-md bg-white/90 dark:bg-white/[0.07] border border-slate-200/80 dark:border-white/10 text-[11.5px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap"
            >
              <span
                className={`h-2 w-2 rounded-full shrink-0 ${
                  !systemOnline ? 'bg-slate-400' : 'bg-[#2E6F40] dark:bg-[#6EE7B7] animate-pulse'
                }`}
              />
              <span>{statusLabel}</span>
            </div>

            <div className="flex items-center gap-1.5">
              {handleToggleTheme && (
                <button
                  type="button"
                  onClick={handleToggleTheme}
                  title={isDark ? 'Chuyển giao diện Sáng' : 'Chuyển giao diện Tối'}
                  className="flex h-7 w-7 items-center justify-center rounded-md bg-white/90 hover:bg-white border border-slate-200/80 dark:border-white/10 text-slate-600 dark:bg-white/[0.07] dark:hover:bg-white/[0.14] dark:text-slate-200 transition-colors cursor-pointer"
                >
                  {isDark ? <Sun size={14} /> : <Moon size={14} />}
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowUserProfileModal(true)}
                title="Hồ sơ cá nhân"
                className="flex h-7 w-7 items-center justify-center rounded-md bg-white/90 hover:bg-white border border-slate-200/80 dark:border-white/10 text-slate-600 dark:bg-white/[0.07] dark:hover:bg-white/[0.14] dark:text-slate-200 transition-colors cursor-pointer"
              >
                <UserCheck size={14} />
              </button>

              {handleLogout && (
                <button
                  type="button"
                  onClick={handleLogout}
                  title="Đăng xuất"
                  className="flex h-7 w-7 items-center justify-center rounded-md bg-white/90 hover:bg-white border border-slate-200/80 dark:border-white/10 text-slate-600 hover:text-slate-900 dark:bg-white/[0.07] dark:hover:bg-white/[0.14] dark:text-slate-200 transition-colors cursor-pointer"
                >
                  <Power size={14} />
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-1.5 py-2.5 border-b border-slate-900/[0.05] dark:border-white/[0.06]">
            <span
              title={statusLabel}
              className={`h-2.5 w-2.5 rounded-full ${
                !systemOnline ? 'bg-slate-400' : 'bg-[#2E6F40] dark:bg-[#6EE7B7] animate-pulse'
              }`}
            />
          </div>
        )}

        {/* User Avatar & Name Row */}
        <button
          type="button"
          onClick={() => setShowUserProfileModal(true)}
          title="Bấm để xem thẻ cá nhân"
          className={`flex w-full items-center hover:bg-slate-900/[0.04] dark:hover:bg-white/[0.04] transition-colors cursor-pointer ${
            isSidebarCollapsed ? 'justify-center py-3.5 px-2' : 'gap-2.5 px-4 py-3 text-left'
          }`}
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#0F2933] via-[#134E4A] to-[#2E6F40] text-white text-[11px] font-semibold shadow-sm">
            {initials}
          </span>
          {!isSidebarCollapsed && (
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                {displayName}
              </p>
              {currentUser?.role && currentUser.role !== 'LOGISTICS_DRIVER' && (
                <p className="truncate text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                  {currentUser.role}
                </p>
              )}
            </div>
          )}
        </button>
      </div>
    </aside>
  );
}
