import React, { useEffect } from 'react';
import { Moon, Settings, Sun, X } from 'lucide-react';

export interface SettingsDialogProps {
  open: boolean;
  bufferLines: number;
  theme: 'light' | 'dark';
  onChangeBufferLines: (lines: number) => void;
  onChangeTheme: (theme: 'light' | 'dark') => void;
  onClose: () => void;
}

export const SettingsDialog: React.FC<SettingsDialogProps> = ({
  open,
  bufferLines,
  theme,
  onChangeBufferLines,
  onChangeTheme,
  onClose,
}) => {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, open]);

  if (!open) return null;

  return (
    <div
      className="settings-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-dialog-title"
      >
        <div className="settings-dialog-head">
          <div className="settings-dialog-title-wrap">
            <Settings size={15} style={{ color: 'var(--accent)' }} />
            <h2 id="settings-dialog-title" className="settings-dialog-title">
              Settings
            </h2>
          </div>
          <button
            type="button"
            className="icon-btn settings-close-btn"
            onClick={onClose}
            aria-label="Close settings"
            title="Close settings"
          >
            <X size={14} />
          </button>
        </div>

        <div className="settings-dialog-body">
          <div className="settings-row">
            <div className="settings-row-info">
              <label htmlFor="settings-context-lines" className="settings-row-label">
                Context lines
              </label>
              <div className="settings-row-desc">
                Unchanged lines shown above and below each change
              </div>
            </div>
            <select
              id="settings-context-lines"
              className="baseline-select settings-select"
              value={bufferLines}
              onChange={(e) => onChangeBufferLines(Number(e.target.value))}
            >
              <option value={0}>0 lines</option>
              <option value={3}>3 lines</option>
              <option value={5}>5 lines</option>
              <option value={10}>10 lines</option>
            </select>
          </div>

          <div className="settings-row">
            <div className="settings-row-info">
              <span className="settings-row-label">Theme</span>
              <div className="settings-row-desc">
                Switch between light and dark appearance
              </div>
            </div>
            <div className="settings-theme-toggle" role="group" aria-label="Theme">
              <button
                type="button"
                className={`settings-theme-btn ${theme === 'light' ? 'active' : ''}`}
                aria-pressed={theme === 'light'}
                onClick={() => onChangeTheme('light')}
              >
                <Sun size={13} />
                <span>Light</span>
              </button>
              <button
                type="button"
                className={`settings-theme-btn ${theme === 'dark' ? 'active' : ''}`}
                aria-pressed={theme === 'dark'}
                onClick={() => onChangeTheme('dark')}
              >
                <Moon size={13} />
                <span>Dark</span>
              </button>
            </div>
          </div>
        </div>

        <div className="settings-dialog-footer">
          <button type="button" className="icon-btn primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
