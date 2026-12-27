import { X } from 'lucide-react';
import type { FeedCadence } from '../../lib/api';

export interface SaveLensFormProps {
  lensName: string;
  lensDescription: string;
  lensCadence: FeedCadence;
  lensShared: boolean;
  savingLens: boolean;
  onClose: () => void;
  onLensNameChange: (val: string) => void;
  onLensDescriptionChange: (val: string) => void;
  onLensCadenceChange: (cadence: FeedCadence) => void;
  onLensSharedChange: (shared: boolean) => void;
  onSubmit: (e: React.FormEvent) => void;
}

export default function SaveLensForm({
  lensName,
  lensDescription,
  lensCadence,
  lensShared,
  savingLens,
  onClose,
  onLensNameChange,
  onLensDescriptionChange,
  onLensCadenceChange,
  onLensSharedChange,
  onSubmit,
}: SaveLensFormProps) {
  return (
    <form
      onSubmit={onSubmit}
      className="px-4 py-3.5 bg-surface-sunken border-b border-edge space-y-2.5"
    >
      <div className="flex items-center justify-between">
        <span className="kicker text-ink">SAVE AS LENS</span>
        <button
          type="button"
          onClick={onClose}
          className="p-0.5 text-ink-muted hover:text-ink"
          aria-label="Cancel save lens"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <input
          type="text"
          value={lensName}
          onChange={(e) => onLensNameChange(e.target.value)}
          placeholder="Lens name"
          className="field text-sm py-1.5"
          maxLength={80}
          required
          autoFocus
        />
        <input
          type="text"
          value={lensDescription}
          onChange={(e) => onLensDescriptionChange(e.target.value)}
          placeholder="Short description (optional)"
          className="field text-sm py-1.5"
          maxLength={300}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center border border-edge bg-canvas">
          {(['today', 'lens', 'digest'] as FeedCadence[]).map((cad, idx) => (
            <button
              key={cad}
              type="button"
              onClick={() => onLensCadenceChange(cad)}
              className={`px-2.5 py-1 font-mono text-[11px] uppercase tracking-[0.06em] ${
                idx > 0 ? 'border-l border-edge' : ''
              } ${lensCadence === cad ? 'bg-ink text-paper' : 'text-ink-secondary hover:bg-surface-sunken'}`}
            >
              {cad === 'today' ? 'Today' : cad === 'digest' ? 'Digest' : 'Saved'}
            </button>
          ))}
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-ink-secondary cursor-pointer select-none">
          <input
            type="checkbox"
            checked={lensShared}
            onChange={(e) => onLensSharedChange(e.target.checked)}
            className="accent-[var(--ink)]"
          />
          Share as Reading Table
        </label>

        <button
          type="submit"
          disabled={savingLens || !lensName.trim()}
          className="btn btn-ink min-h-0 py-1 px-3 text-[11px]"
        >
          {savingLens ? 'Saving…' : 'Save Lens'}
        </button>
      </div>
    </form>
  );
}
