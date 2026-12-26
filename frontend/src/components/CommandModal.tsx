import { useEffect } from 'react';
import { X } from 'lucide-react';
import RichSearchBar from './RichSearchBar';

interface CommandModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function CommandModal({ isOpen, onClose }: CommandModalProps) {
  // Escape closes the sheet when <rich-input>'s internal popover is not open
  useEffect(() => {
    if (!isOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        const openPopover = document
          .querySelector('rich-input[data-rich-switchboard="modal"]')
          ?.shadowRoot?.querySelector('.popover:popover-open');
        if (openPopover) return;
        e.preventDefault();
        onClose();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-canvas lg:bg-black/45 flex flex-col lg:items-center lg:justify-start lg:pt-16 backdrop-animate"
      onClick={onClose}
    >
      <div
        className="w-full h-dvh lg:h-auto lg:max-h-[82vh] lg:max-w-2xl bg-canvas lg:border lg:border-edge lg:switchboard-sheet flex flex-col overflow-hidden safe-area-top safe-area-bottom modal-animate"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Search and commands"
      >
        {/* Header bar with accessible 44x44px Close button */}
        <div className="flex items-center justify-between pl-4 pr-1 h-12 border-b border-edge bg-surface-sunken shrink-0">
          <span className="kicker text-ink">Search &amp; discover</span>
          <div className="flex items-center gap-1">
            <kbd className="hidden lg:inline-flex mr-1">esc</kbd>
            <button
              type="button"
              onClick={onClose}
              className="w-11 h-11 flex items-center justify-center text-ink-muted hover:text-ink hover:bg-canvas"
              aria-label="Close search"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Full-height scrollable <rich-input> Search sheet (no misplaced floating tab bar) */}
        <RichSearchBar
          variant="modal"
          autoFocus
          onClose={onClose}
          className="flex-1 min-h-0 flex flex-col"
        />
      </div>
    </div>
  );
}
