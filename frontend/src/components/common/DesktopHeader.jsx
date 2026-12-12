import React, { useRef, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  Search,
  Clock,
  Trash2,
  Sun,
  Moon,
  QrCode,
  Power,
  ArrowUpRight,
} from '../MomentumIcons';

export default function DesktopHeader({
  searchQuery,
  setSearchQuery,
  searchHistory = [],
  isSearchHistoryOpen,
  setIsSearchHistoryOpen,
  handleExecuteSearch,
  handleClearSearchHistory,
  batches = [],
  selectedBatch,
  currentUser,
  setShowUserProfileModal,
  handleLogout,
  isDark,
  handleToggleTheme,
}) {
  const searchContainerRef = useRef(null);

  useEffect(() => {
    function handleClickOutside(event) {
      if (searchContainerRef.current && !searchContainerRef.current.contains(event.target)) {
        setIsSearchHistoryOpen(false);
      }
    }
    if (isSearchHistoryOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isSearchHistoryOpen, setIsSearchHistoryOpen]);

  const displayName = currentUser?.fullName || currentUser?.username || 'Người dùng';
  const initials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(-2)
    .map((w) => w[0])
    .join('')
    .toUpperCase() || 'U';

  const traceHref = selectedBatch?.batch_code
    ? `/trace/${encodeURIComponent(selectedBatch.batch_code)}?readonly=1`
    : batches[0]?.batch_code
      ? `/trace/${encodeURIComponent(batches[0].batch_code)}?readonly=1`
      : '/trace';

  return (
    <header className="sticky top-0 z-30 hidden items-center gap-3 px-6 pt-4 pb-2 bg-transparent lg:flex">
      {/* Search Bar */}
      <div className="relative flex-1 max-w-[380px]" ref={searchContainerRef}>
        <div className="flex items-center gap-2 rounded-lg border border-slate-200/80 bg-white/85 backdrop-blur-md px-3.5 py-2 shadow-sm focus-within:border-[#134E4A] focus-within:bg-white dark:border-white/10 dark:bg-[#0F171A]/85 dark:focus-within:border-[#2E6F40] transition-all">
          <Search size={15} className="text-slate-400 shrink-0" />
          <input
            type="text"
            value={searchQuery}
            onFocus={() => setIsSearchHistoryOpen(true)}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleExecuteSearch(searchQuery);
            }}
            placeholder="Tìm kiếm mã lô, sản phẩm, xe..."
            className="w-full bg-transparent text-[13px] font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-white"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                if (handleExecuteSearch) handleExecuteSearch('');
              }}
              className="text-xs font-semibold text-slate-400 hover:text-slate-700 px-1 cursor-pointer"
              title="Xóa tìm kiếm"
            >
              &times;
            </button>
          )}
        </div>

        {isSearchHistoryOpen && searchHistory.length > 0 && (
          <div className="absolute left-0 right-0 top-full mt-2 rounded-xl border border-slate-200 bg-white/95 backdrop-blur-xl p-3 shadow-xl dark:border-white/10 dark:bg-[#0F171A]/95 z-50">
            <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100 dark:border-white/10 text-xs font-semibold text-slate-400">
              <span className="flex items-center gap-1.5">
                <Clock size={13} /> Tìm kiếm gần đây
              </span>
              <button
                type="button"
                onClick={handleClearSearchHistory}
                className="hover:text-slate-900 dark:hover:text-white transition-colors flex items-center gap-1 cursor-pointer"
              >
                <Trash2 size={12} /> Xóa
              </button>
            </div>
            <div className="space-y-1">
              {searchHistory.map((item, idx) => (
                <div
                  key={idx}
                  onClick={() => handleExecuteSearch(item)}
                  className="flex items-center justify-between px-3 py-2 rounded-lg text-[13px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer transition-colors"
                >
                  <span className="truncate">{item}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Selected Batch Indicator */}
      <div className="hidden xl:flex items-center">
        <div
          className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[12.5px] font-medium shadow-sm backdrop-blur-md transition-all ${
            selectedBatch?.batch_code
              ? 'border-slate-200/80 bg-white/85 text-slate-800 dark:border-white/10 dark:bg-[#0F171A]/85 dark:text-slate-100'
              : 'border-slate-200/70 bg-white/60 text-slate-400 dark:border-white/5 dark:bg-[#0F171A]/60'
          }`}
        >
          <span
            className={`h-2 w-2 rounded-full ${
              selectedBatch?.batch_code ? 'bg-[#134E4A] dark:bg-[#6EE7B7]' : 'bg-slate-300 dark:bg-slate-600'
            }`}
          />
          {selectedBatch?.batch_code ? (
            <div className="flex items-center gap-1.5">
              <span className="font-mono font-semibold text-[#134E4A] dark:text-[#6EE7B7]">
                {selectedBatch.batch_code}
              </span>
              {selectedBatch.product_name && (
                <span className="text-slate-600 dark:text-slate-300 truncate max-w-[170px]">
                  &bull; {selectedBatch.product_name}
                </span>
              )}
            </div>
          ) : (
            <span>Chưa chọn lô hàng</span>
          )}
        </div>
      </div>

      {/* Right Controls */}
      <div className="ml-auto flex items-center gap-2.5">
        {/* User Profile Pill */}
        <div
          onClick={() => setShowUserProfileModal(true)}
          title="Bấm để xem hồ sơ tài khoản"
          className="flex items-center gap-2 rounded-lg border border-slate-200/80 bg-white/85 backdrop-blur-md pl-2 pr-2.5 py-1.5 shadow-sm dark:border-white/10 dark:bg-[#0F171A]/85 cursor-pointer hover:border-[#134E4A]/50 transition-all"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br from-[#0F2933] via-[#134E4A] to-[#2E6F40] text-white text-[11px] font-semibold uppercase">
            {initials}
          </span>
          <div className="text-left leading-tight">
            <div className="text-[12.5px] font-semibold text-slate-900 dark:text-white truncate max-w-[125px]">
              {displayName}
            </div>
            {currentUser?.role && currentUser.role !== 'LOGISTICS_DRIVER' && (
              <div className="text-[10px] font-semibold text-[#134E4A] dark:text-[#6EE7B7]">
                {currentUser.role}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleLogout();
            }}
            title="Đăng xuất"
            className="ml-0.5 p-1 rounded-md text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            <Power size={13} />
          </button>
        </div>

        {/* Icon-Only Theme Toggle Button */}
        <button
          type="button"
          onClick={handleToggleTheme}
          aria-label={isDark ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
          title={isDark ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200/80 bg-white/85 backdrop-blur-md text-slate-700 shadow-sm hover:bg-white dark:border-white/10 dark:bg-[#0F171A]/85 dark:text-slate-200 dark:hover:bg-[#162227] transition-all cursor-pointer"
        >
          {isDark ? <Sun size={16} /> : <Moon size={16} />}
        </button>

        {/* Portal Trace Link */}
        <Link
          to={traceHref}
          target="_blank"
          rel="noreferrer"
          className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-gradient-to-r from-[#0F2933] via-[#134E4A] to-[#2E6F40] hover:brightness-110 text-white text-[12.5px] font-semibold shadow-sm transition-all whitespace-nowrap"
        >
          <QrCode size={14} />
          <span>Cổng tra cứu</span>
          <ArrowUpRight size={13} />
        </Link>
      </div>
    </header>
  );
}
