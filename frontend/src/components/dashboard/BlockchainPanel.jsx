import React from 'react';
import { BlockchainShield, ArrowUpRight } from '../MomentumIcons';

export default function BlockchainPanel({
  blockchainVerification,
  setActiveTab,
}) {
  const isLoaded = blockchainVerification != null;
  const isChainValid = isLoaded ? (blockchainVerification.chainValid === true) : null;
  const totalBlocks = blockchainVerification?.totalBlocks ?? 0;

  return (
    <div className="relative overflow-hidden rounded-xl border border-slate-200/90 bg-white p-5 sm:p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F171A]">
      {/* Vệt sáng ấm tinh tế nền góc phải */}
      <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-[#134E4A]/[0.05] dark:bg-[#1B6B5C]/[0.05] blur-3xl dark:bg-[#134E4A]/[0.10] dark:bg-[#1B6B5C]/[0.10]" />

      <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        {/* Cột trái: Biểu tượng khiên bảo mật bản to đầy đặn + Tiêu đề */}
        <div className="flex items-start sm:items-center gap-4 sm:gap-5">
          <span className="flex h-12 w-12 sm:h-14 sm:w-14 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#134E4A] to-[#0F3D3A] text-white shadow-sm">
            <BlockchainShield size={30} />
          </span>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-2.5 py-0.5 rounded-md text-[10.5px] font-bold uppercase tracking-wider bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 text-[#134E4A] dark:text-[#5EEAD4] border border-[#134E4A]/20 dark:border-[#2E6F40]/20">
                Trụ cột chuỗi khối bất biến
              </span>
              <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[10.5px] font-semibold border ${!isLoaded
                  ? 'bg-neutral-500/10 text-neutral-500 border-neutral-500/20'
                  : isChainValid
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
                    : 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/20'
                }`}>
                <span className={`w-1.5 h-1.5 rounded-full ${!isLoaded ? 'bg-neutral-400' : isChainValid ? 'bg-emerald-500 animate-pulse' : 'bg-red-500 animate-ping'
                  }`} />
                {!isLoaded ? 'Đang đối soát sổ cái...' : isChainValid ? 'Sổ cái đồng bộ 100%' : 'Cảnh báo sai lệch'}
              </span>
            </div>
            <h3 className="text-base sm:text-lg font-extrabold text-[#1A1A1A] dark:text-[#F5F5F5] mt-1.5">
              Bảo chứng toàn vẹn chuỗi khối & chống gian lận
            </h3>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 max-w-2xl leading-relaxed">
              Toàn bộ nhật ký vi khí hậu IoT, biên bản kiểm định KCS và giao dịch xuất kho đều được xác thực mật mã ECDSA secp256r1 không thể làm giả.
            </p>
          </div>
        </div>

        {/* Cột phải: Thẻ chỉ số đối soát + Nút bấm tông cam SmartChain */}
        <div className="flex items-center gap-3 sm:gap-4 flex-wrap lg:flex-nowrap border-t lg:border-t-0 pt-4 lg:pt-0 border-slate-200/90 dark:border-white/5">
          <div className="px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-white/[0.03] border border-slate-200/90 dark:border-white/10 min-w-[125px]">
            <div className="text-[10px] font-bold uppercase tracking-wider text-neutral-400">Trạng thái đối soát</div>
            <div className={`text-base font-bold mt-0.5 ${!isLoaded ? 'text-neutral-400' : isChainValid ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
              }`}>
              {!isLoaded ? 'Đang tải...' : isChainValid ? '100% Khớp' : '0% Sai lệch'}
            </div>
          </div>
          <div className="px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-white/[0.03] border border-slate-200/90 dark:border-white/10 min-w-[100px]">
            <div className="text-[10px] font-bold uppercase tracking-wider text-neutral-400">Khối sổ cái</div>
            <div className="text-base font-bold text-[#1A1A1A] dark:text-[#F5F5F5] mt-0.5 tabular-nums">
              {totalBlocks} khối
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('trace')}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#134E4A] dark:bg-[#1B6B5C] hover:bg-[#0F3D3A] text-white text-xs font-semibold shadow-sm transition-all whitespace-nowrap cursor-pointer"
          >
            Tra cứu sổ cái
            <ArrowUpRight size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}

