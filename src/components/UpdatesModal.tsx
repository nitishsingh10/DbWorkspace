import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import brandLogo from '../assets/logo.png';
import { useWorkbenchStore } from '../store/useWorkbenchStore';
import {
  APP_VERSION_FALLBACK,
  RELEASES_URL,
  UpdateCheckOutcome,
  checkForAppUpdate,
  installUpdateAndRelaunch,
  readCurrentAppVersion,
} from '../services/updaterService';

export function UpdatesModal({ onClose }: { onClose: () => void }) {
  const { autoCheckUpdates, updateInfo, setAutoCheckUpdates, setUpdateInfo } = useWorkbenchStore();

  const [version, setVersion] = useState(APP_VERSION_FALLBACK);
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [outcome, setOutcome] = useState<UpdateCheckOutcome | null>(updateInfo);

  useEffect(() => {
    readCurrentAppVersion().then(setVersion);
  }, []);

  const handleCheck = async () => {
    setChecking(true);
    try {
      const res = await checkForAppUpdate();
      setOutcome(res);
      setUpdateInfo(res.available ? res : null);
    } finally {
      setChecking(false);
    }
  };

  const handleInstall = async () => {
    if (!outcome?.handle) return;
    setInstalling(true);
    setProgress(0);
    try {
      await installUpdateAndRelaunch(outcome.handle, setProgress);
    } catch (e) {
      setOutcome({
        ...outcome,
        error: e instanceof Error ? e.message : String(e),
      });
      setInstalling(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-xl border border-[var(--tp-border)] bg-[var(--tp-surface)] text-[var(--tp-text)] shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-[var(--tp-border)] bg-[var(--tp-elevated)] flex items-center justify-between">
          <span className="text-sm font-semibold">About & Updates</span>
          <button
            onClick={onClose}
            className="p-1 rounded-md text-[var(--tp-muted)] hover:text-[var(--tp-text)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          <div className="flex items-center gap-3.5">
            <img
              src={brandLogo}
              alt="DbWorkspace Logo"
              className="w-12 h-12 rounded-xl shadow-sm shrink-0"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-base font-semibold">DbWorkspace</span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono border border-[var(--tp-border)] bg-[var(--tp-bg)] text-[var(--tp-muted)]">
                  v{version}
                </span>
              </div>
              <p className="text-[11px] text-[var(--tp-muted)] mt-0.5">
                Free, open-source universal database studio for learning & everyday SQL / NoSQL.
              </p>
            </div>
          </div>

          <div className="rounded-lg border border-[var(--tp-border)] bg-[var(--tp-bg)] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-medium">Application Updates</span>
              <button
                type="button"
                onClick={handleCheck}
                disabled={checking || installing}
                className="px-2.5 py-1 rounded-md border border-[var(--tp-border)] bg-[var(--tp-surface)] hover:bg-[var(--tp-elevated)] inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {checking ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <RefreshCw className="w-3 h-3" />
                )}
                Check Now
              </button>
            </div>

            {outcome && !outcome.supported && (
              <div className="text-[11px] text-[var(--tp-muted)]">
                In-app self-updates run inside the desktop installer build. You can download latest
                installers anytime from{' '}
                <a
                  href={RELEASES_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="underline hover:text-[var(--tp-text)] inline-flex items-center gap-0.5"
                  style={{ color: 'var(--tp-accent)' }}
                >
                  GitHub Releases <ExternalLink className="w-2.5 h-2.5" />
                </a>
                .
              </div>
            )}

            {outcome?.supported && outcome.available && (
              <div className="space-y-2.5 pt-1">
                <div className="flex items-center justify-between text-emerald-400 font-medium">
                  <span>Update v{outcome.version} is available</span>
                </div>
                {outcome.notes && (
                  <div className="max-h-24 overflow-y-auto rounded border border-[var(--tp-border)] bg-[var(--tp-surface)] p-2 text-[11px] text-[var(--tp-muted)] whitespace-pre-wrap">
                    {outcome.notes}
                  </div>
                )}
                {progress !== null && (
                  <div className="w-full h-1.5 rounded-full bg-[var(--tp-elevated)] overflow-hidden">
                    <div
                      className="h-full transition-all"
                      style={{ width: `${progress}%`, backgroundColor: 'var(--tp-accent)' }}
                    />
                  </div>
                )}
                <button
                  type="button"
                  onClick={handleInstall}
                  disabled={installing}
                  className="w-full py-1.5 rounded-lg font-medium tp-accent-btn inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  {installing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  {installing ? `Downloading (${progress ?? 0}%)...` : 'Download & Restart App'}
                </button>
              </div>
            )}

            {outcome?.supported && !outcome.available && !outcome.error && (
              <div className="flex items-center gap-1.5 text-[11px] text-emerald-400">
                <CheckCircle2 className="w-3.5 h-3.5" />
                You are running the latest version (v{outcome.currentVersion}).
              </div>
            )}

            {outcome?.error && (
              <div className="text-[11px] text-rose-400 break-words">
                Update check failed: {outcome.error}
              </div>
            )}

            <label className="flex items-center justify-between pt-2 border-t border-[var(--tp-border)] text-[11px] text-[var(--tp-muted)] cursor-pointer">
              <span>Check for updates automatically on startup</span>
              <input
                type="checkbox"
                checked={autoCheckUpdates}
                onChange={(e) => setAutoCheckUpdates(e.target.checked)}
                className="rounded accent-blue-500"
              />
            </label>
          </div>

          <div className="flex items-center justify-between text-[11px] text-[var(--tp-muted)]">
            <span className="inline-flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5" /> MIT Open Source
            </span>
            <a
              href="https://github.com/nitishsingh10/DbWorkspace"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 hover:text-[var(--tp-text)]"
            >
              github.com/nitishsingh10/DbWorkspace <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
