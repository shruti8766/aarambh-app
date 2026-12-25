import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'motion/react';
import { X } from 'lucide-react';

export interface MobileSafeModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  titleId?: string;
  zIndexClass?: string;
  onSubmit?: (e: React.FormEvent<HTMLFormElement>) => void;
  footer: React.ReactNode;
  children: React.ReactNode;
  closeDisabled?: boolean;
}

/**
 * Shared mobile-safe bottom-sheet / desktop-centered modal wrapper.
 * Rendered via a portal to document.body so parent transforms never trap
 * `position: fixed`, keeping the sheet flush at bottom-0 on mobile.
 */
export function MobileSafeModal({
  isOpen,
  onClose,
  title,
  subtitle,
  titleId,
  zIndexClass = 'z-[100]',
  onSubmit,
  footer,
  children,
  closeDisabled = false,
}: MobileSafeModalProps) {
  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget && !closeDisabled) {
      onClose();
    }
  };

  if (typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={handleBackdropClick}
          className={`fixed inset-0 ${zIndexClass} bg-black/50 flex flex-col justify-end p-0 sm:justify-center sm:items-center sm:p-4 pt-[max(env(safe-area-inset-top),2.5rem)]`}
        >
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-h-[92dvh] sm:max-w-lg sm:max-h-[90vh] bg-white rounded-t-2xl sm:rounded-2xl flex flex-col overflow-hidden shadow-2xl"
          >
            {/* Pinned Header */}
            <div className="shrink-0 flex items-center justify-between px-4 py-3 border-b border-slate-100">
              <div className="min-w-0 pr-2">
                <h3
                  id={titleId}
                  className="text-base sm:text-lg font-black text-gray-900 tracking-tight truncate"
                >
                  {title}
                </h3>
                {subtitle && (
                  <p className="text-[11px] font-medium text-gray-400 truncate">
                    {subtitle}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                disabled={closeDisabled}
                aria-label="Close dialog"
                className="shrink-0 min-w-[36px] min-h-[36px] flex items-center justify-center text-gray-500 hover:text-gray-900 hover:bg-gray-100 rounded-xl transition-colors cursor-pointer disabled:opacity-40"
              >
                <X size={20} />
              </button>
            </div>

            {onSubmit ? (
              <form
                onSubmit={onSubmit}
                className="flex flex-col flex-1 min-h-0 overflow-hidden"
              >
                {/* Scrollable Body */}
                <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 overscroll-contain">
                  {children}
                </div>

                {/* Pinned Footer */}
                <div className="shrink-0 flex items-center justify-end gap-2 px-4 py-3 border-t border-slate-100 bg-white pb-[max(env(safe-area-inset-bottom),0.75rem)]">
                  {footer}
                </div>
              </form>
            ) : (
              <>
                <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 overscroll-contain">
                  {children}
                </div>
                <div className="shrink-0 flex items-center justify-end gap-2 px-4 py-3 border-t border-slate-100 bg-white pb-[max(env(safe-area-inset-bottom),0.75rem)]">
                  {footer}
                </div>
              </>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
