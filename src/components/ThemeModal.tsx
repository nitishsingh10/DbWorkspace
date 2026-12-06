import React from 'react';
import { Check, Moon, Palette, RotateCcw, Sun, X } from 'lucide-react';
import { useWorkbenchStore } from '../store/useWorkbenchStore';
import { DEFAULT_THEME_CONFIG, THEME_PRESETS } from '../themes/themeManager';
import { ThemeDensity, ThemeRadius, WorkbenchThemeConfig } from '../types/workbench';

const ACCENT_SWATCHES = [
  '#3b82f6',
  '#2563eb',
  '#0ea5e9',
  '#88c0d0',
  '#6366f1',
  '#10b981',
  '#f59e0b',
  '#ec4899',
];

const COLOR_FIELDS: Array<{ key: keyof WorkbenchThemeConfig; label: string }> = [
  { key: 'accent', label: 'Accent' },
  { key: 'bg', label: 'Canvas' },
  { key: 'surface', label: 'Surface' },
  { key: 'elevated', label: 'Toolbar' },
  { key: 'border', label: 'Border' },
  { key: 'text', label: 'Text' },
];

export function ThemeModal({ onClose }: { onClose: () => void }) {
  const { themeConfig, setThemeConfig } = useWorkbenchStore();

  const patchTheme = (partial: Partial<WorkbenchThemeConfig>, markCustom = true) => {
    setThemeConfig({
      ...themeConfig,
      ...partial,
      id: markCustom ? 'custom' : (partial.id ?? themeConfig.id),
      name: markCustom ? 'Custom Theme' : (partial.name ?? themeConfig.name),
    });
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-xl border border-[var(--tp-border)] bg-[var(--tp-surface)] text-[var(--tp-text)] shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Palette className="w-4 h-4" style={{ color: 'var(--tp-accent)' }} />
            <div>
              <h2 className="text-sm font-semibold">Appearance & Custom Theme</h2>
              <p className="text-[11px] text-[var(--tp-muted)]">
                Choose a preset or tailor colors and spacing for long study sessions.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-md text-[var(--tp-muted)] hover:text-[var(--tp-text)] hover:bg-[var(--tp-surface)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 text-xs">
          {/* Built-in Presets */}
          <div className="space-y-2.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--tp-muted)]">
              Themes
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {THEME_PRESETS.map((preset) => {
                const active = themeConfig.id === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() =>
                      setThemeConfig({
                        ...preset,
                        radius: themeConfig.radius,
                        density: themeConfig.density,
                        editorFontSize: themeConfig.editorFontSize,
                      })
                    }
                    className="text-left p-2.5 rounded-lg border transition relative group"
                    style={{
                      backgroundColor: preset.bg,
                      borderColor: active ? preset.accent : preset.border,
                      boxShadow: active ? `0 0 0 1px ${preset.accent}` : undefined,
                      color: preset.text,
                    }}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-1">
                        <span
                          className="w-3 h-3 rounded-full"
                          style={{ backgroundColor: preset.accent }}
                        />
                        <span
                          className="w-3 h-3 rounded-full border"
                          style={{
                            backgroundColor: preset.surface,
                            borderColor: preset.border,
                          }}
                        />
                        <span
                          className="w-3 h-3 rounded-full border"
                          style={{
                            backgroundColor: preset.elevated,
                            borderColor: preset.border,
                          }}
                        />
                      </div>
                      {active && (
                        <Check className="w-3.5 h-3.5" style={{ color: preset.accent }} />
                      )}
                    </div>
                    <div className="font-medium text-xs truncate">{preset.name}</div>
                    <div className="text-[10px] opacity-70 capitalize">{preset.appearance}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Custom Colors */}
          <div className="space-y-3 pt-1 border-t border-[var(--tp-border)]">
            <div className="flex items-center justify-between pt-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--tp-muted)]">
                Custom Palette {themeConfig.id === 'custom' && '• Active'}
              </span>

              <div className="inline-flex rounded-md border border-[var(--tp-border)] bg-[var(--tp-bg)] p-0.5">
                <button
                  type="button"
                  onClick={() => patchTheme({ appearance: 'dark' })}
                  className={`px-2 py-0.5 rounded text-[11px] inline-flex items-center gap-1 ${
                    themeConfig.appearance === 'dark'
                      ? 'bg-[var(--tp-surface)] text-[var(--tp-text)] shadow-xs'
                      : 'text-[var(--tp-muted)]'
                  }`}
                >
                  <Moon className="w-3 h-3" /> Dark
                </button>
                <button
                  type="button"
                  onClick={() => patchTheme({ appearance: 'light' })}
                  className={`px-2 py-0.5 rounded text-[11px] inline-flex items-center gap-1 ${
                    themeConfig.appearance === 'light'
                      ? 'bg-[var(--tp-surface)] text-[var(--tp-text)] shadow-xs'
                      : 'text-[var(--tp-muted)]'
                  }`}
                >
                  <Sun className="w-3 h-3" /> Light
                </button>
              </div>
            </div>

            {/* Quick Accent Swatches */}
            <div className="flex items-center justify-between gap-3">
              <span className="text-[var(--tp-muted)]">Accent Color</span>
              <div className="flex items-center gap-1.5">
                {ACCENT_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => patchTheme({ accent: hex })}
                    title={hex}
                    className={`w-5 h-5 rounded-full border transition ${
                      themeConfig.accent.toLowerCase() === hex
                        ? 'scale-110 ring-2 ring-offset-1 ring-offset-[var(--tp-surface)]'
                        : 'border-white/20 hover:scale-105'
                    }`}
                    style={{
                      backgroundColor: hex,
                      borderColor: themeConfig.accent.toLowerCase() === hex ? '#ffffff' : undefined,
                    }}
                  />
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {COLOR_FIELDS.map(({ key, label }) => {
                const value = String(themeConfig[key]);
                return (
                  <label
                    key={key}
                    className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border border-[var(--tp-border)] bg-[var(--tp-bg)] cursor-pointer hover:border-[var(--tp-muted)]/60"
                  >
                    <span className="text-[11px] font-medium">{label}</span>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[10px] text-[var(--tp-muted)] uppercase">
                        {value}
                      </span>
                      <input
                        type="color"
                        value={value}
                        onChange={(e) => patchTheme({ [key]: e.target.value })}
                        className="w-5 h-5 rounded border-0 bg-transparent p-0 cursor-pointer"
                      />
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Comfort & Typography */}
          <div className="space-y-3 pt-2 border-t border-[var(--tp-border)]">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--tp-muted)]">
              Comfort & Typography
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <div className="text-[11px] text-[var(--tp-muted)] mb-1">Corners</div>
                <div className="grid grid-cols-3 rounded-lg border border-[var(--tp-border)] bg-[var(--tp-bg)] p-0.5">
                  {(['sharp', 'balanced', 'rounded'] as ThemeRadius[]).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => patchTheme({ radius: r }, false)}
                      className={`py-1 rounded text-[11px] capitalize ${
                        themeConfig.radius === r
                          ? 'bg-[var(--tp-surface)] text-[var(--tp-text)] font-medium'
                          : 'text-[var(--tp-muted)]'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-[11px] text-[var(--tp-muted)] mb-1">Density</div>
                <div className="grid grid-cols-2 rounded-lg border border-[var(--tp-border)] bg-[var(--tp-bg)] p-0.5">
                  {(['comfortable', 'compact'] as ThemeDensity[]).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => patchTheme({ density: d }, false)}
                      className={`py-1 rounded text-[11px] capitalize ${
                        themeConfig.density === d
                          ? 'bg-[var(--tp-surface)] text-[var(--tp-text)] font-medium'
                          : 'text-[var(--tp-muted)]'
                      }`}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-[11px] text-[var(--tp-muted)] mb-1">
                  SQL Size ({themeConfig.editorFontSize}px)
                </div>
                <div className="grid grid-cols-4 rounded-lg border border-[var(--tp-border)] bg-[var(--tp-bg)] p-0.5">
                  {[12, 13, 14, 15].map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => patchTheme({ editorFontSize: sz }, false)}
                      className={`py-1 rounded text-[11px] font-mono ${
                        themeConfig.editorFontSize === sz
                          ? 'bg-[var(--tp-surface)] text-[var(--tp-text)] font-medium'
                          : 'text-[var(--tp-muted)]'
                      }`}
                    >
                      {sz}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[var(--tp-border)] bg-[var(--tp-elevated)] flex items-center justify-between text-xs">
          <button
            type="button"
            onClick={() => setThemeConfig(DEFAULT_THEME_CONFIG)}
            className="inline-flex items-center gap-1.5 text-[var(--tp-muted)] hover:text-[var(--tp-text)]"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset Default
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg font-medium tp-accent-btn"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
