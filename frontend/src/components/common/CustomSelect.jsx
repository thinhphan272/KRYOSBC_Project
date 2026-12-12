import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, CheckCircle } from '../MomentumIcons';

/**
 * CustomSelect - Menu sổ xuống được thiết kế theo chuẩn SmartChain Design System
 * Thay thế hoàn toàn thẻ <select> mặc định thô kệch của trình duyệt.
 */
export default function CustomSelect({
  value,
  onChange,
  options = [],
  placeholder = 'Chọn một mục...',
  className = '',
  popoverClassName = '',
  align = 'left',
  size = 'md', // 'sm' | 'md' | 'lg'
  dotIndicator = false,
}) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef(null);

  // Đóng dropdown khi nhấp ra ngoài hoặc nhấn phím ESC
  useEffect(() => {
    function handleClickOutside(event) {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    }
    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const selectedOption = options.find((opt) => String(opt.value) === String(value));

  const sizeClasses = {
    sm: 'py-1.5 px-3 text-[11.5px]',
    md: 'py-2 px-3.5 text-xs',
    lg: 'py-2.5 px-4 text-[13px]',
  }[size] || 'py-2 px-3.5 text-xs';

  return (
    <div className="relative inline-block text-left" ref={containerRef}>
      {/* Trigger Button */}
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className={`inline-flex items-center justify-between gap-2.5 rounded-lg border border-slate-200/90 bg-white font-semibold text-[#1A1A1A] shadow-sm transition-all hover:border-[#134E4A]/50 dark:border-[#2E6F40]/50 hover:bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 focus:outline-none dark:border-slate-800 dark:bg-[#0F171A] dark:text-[#F5F5F5] ${sizeClasses} ${className}`}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
      >
        <div className="flex items-center gap-2 truncate">
          {dotIndicator && (
            <span className="h-2 w-2 rounded-full bg-[#134E4A] dark:bg-[#1B6B5C] shrink-0 animate-pulse" />
          )}
          <span className="truncate">
            {selectedOption ? selectedOption.label : placeholder}
          </span>
          {selectedOption?.subLabel && (
            <span className="hidden sm:inline text-neutral-400 font-normal truncate">
              &bull; {selectedOption.subLabel}
            </span>
          )}
        </div>
        <ChevronDown
          size={14}
          className={`shrink-0 text-neutral-400 transition-transform duration-200 ${
            isOpen ? 'rotate-180 text-[#134E4A] dark:text-[#5EEAD4]' : ''
          }`}
        />
      </button>

      {/* Dropdown Popover */}
      {isOpen && (
        <div
          className={`absolute z-50 mt-2 min-w-[240px] max-w-[380px] rounded-xl border border-slate-200/90 bg-white/98 p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.12)] backdrop-blur-xl dark:border-slate-800 dark:bg-[#0F171A]/95 animate-in fade-in zoom-in-95 duration-150 ${
            align === 'right' ? 'right-0' : 'left-0'
          } ${popoverClassName}`}
          role="listbox"
        >
          <div className="max-h-64 overflow-y-auto space-y-1 overscroll-contain pr-1 custom-scrollbar">
            {options.map((opt) => {
              const isSelected = String(opt.value) === String(value);
              return (
                <button
                  type="button"
                  key={opt.value}
                  onClick={() => {
                    onChange(opt.value);
                    setIsOpen(false);
                  }}
                  role="option"
                  aria-selected={isSelected}
                  className={`w-full text-left flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-xs font-semibold cursor-pointer transition-all ${
                    isSelected
                      ? 'bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 text-[#134E4A] dark:text-[#5EEAD4] font-bold'
                      : 'text-neutral-700 hover:bg-slate-50 hover:text-[#1A1A1A] dark:text-neutral-300 dark:hover:bg-white/5 dark:hover:text-white'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 truncate">
                      <span className="truncate">{opt.label}</span>
                    </div>
                    {opt.subLabel && (
                      <div className="text-[10.5px] text-neutral-400 font-normal truncate mt-0.5">
                        {opt.subLabel}
                      </div>
                    )}
                  </div>
                  {isSelected && (
                    <span className="text-[#134E4A] dark:text-[#5EEAD4] shrink-0">
                      <CheckCircle size={15} />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

