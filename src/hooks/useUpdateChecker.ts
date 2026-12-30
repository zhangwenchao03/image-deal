import { useCallback, useEffect, useRef, useState } from "react";
import type {
  UpdateCheckResult,
  UpdateDownloadProgressEvent,
  UpdateDownloadResult,
  UpdateInstallResult,
} from "../types/ipc";
import {
  checkForUpdates,
  downloadUpdate,
  installUpdate,
  openDownloadedFile,
  openExternalUrl,
  revealInExplorer,
  subscribeUpdateDownloadProgress,
} from "../lib/tauri";

export type UpdateCheckStatus = "idle" | "checking" | "checked" | "error";
export type UpdateDownloadStatus = "idle" | "downloading" | "done" | "error";

export interface UpdateCheckerState {
  status: UpdateCheckStatus;
  info: UpdateCheckResult | null;
  checkError: string | null;
  downloadStatus: UpdateDownloadStatus;
  downloadProgress: UpdateDownloadProgressEvent | null;
  downloadedFile: UpdateDownloadResult | null;
  downloadError: string | null;
  installing: boolean;
  installResult: UpdateInstallResult | null;
  installError: string | null;
  actionError: string | null;
  checkNow: (options?: { silent?: boolean }) => Promise<void>;
  startDownload: () => Promise<void>;
  openInstaller: () => Promise<void>;
  revealInstaller: () => Promise<void>;
  openUrl: (url: string) => Promise<void>;
}

export function useUpdateChecker(): UpdateCheckerState {
  const [status, setStatus] = useState<UpdateCheckStatus>("idle");
  const [info, setInfo] = useState<UpdateCheckResult | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);

  const [downloadStatus, setDownloadStatus] =
    useState<UpdateDownloadStatus>("idle");
  const [downloadProgress, setDownloadProgress] =
    useState<UpdateDownloadProgressEvent | null>(null);
  const [downloadedFile, setDownloadedFile] =
    useState<UpdateDownloadResult | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const [installing, setInstalling] = useState(false);
  const [installResult, setInstallResult] =
    useState<UpdateInstallResult | null>(null);
  const [installError, setInstallError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const checkingRef = useRef(false);
  const checkSilentRef = useRef(true);
  const downloadingRef = useRef(false);
  const installingRef = useRef(false);
  const infoRef = useRef<UpdateCheckResult | null>(null);
  infoRef.current = info;
  const downloadedRef = useRef<UpdateDownloadResult | null>(null);
  downloadedRef.current = downloadedFile;

  // Subscribe once to streaming download progress events
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let cancelled = false;

    void subscribeUpdateDownloadProgress((evt) => {
      setDownloadProgress(evt);
    }).then((fn) => {
      if (cancelled) {
        fn();
      } else {
        unlisten = fn;
      }
    });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  const checkNow = useCallback(async (options?: { silent?: boolean }) => {
    const silent = options?.silent === true;

    // Never disrupt an active download or install
    if (downloadingRef.current || installingRef.current) return;

    // Coalesce concurrent checks (including React StrictMode double-effects)
    if (checkingRef.current) {
      if (!silent) {
        checkSilentRef.current = false;
        setStatus("checking");
        setCheckError(null);
      }
      return;
    }

    checkingRef.current = true;
    checkSilentRef.current = silent;

    if (!silent) {
      setStatus("checking");
      setCheckError(null);
      setActionError(null);
    }

    try {
      const result = await checkForUpdates();
      if (
        infoRef.current &&
        infoRef.current.latestVersion !== result.latestVersion
      ) {
        setDownloadStatus("idle");
        setDownloadProgress(null);
        setDownloadedFile(null);
        setDownloadError(null);
        setInstalling(false);
        installingRef.current = false;
        setInstallResult(null);
        setInstallError(null);
      }
      setInfo(result);
      setStatus("checked");
      setCheckError(null);
    } catch (err) {
      if (!checkSilentRef.current) {
        setStatus("error");
        setCheckError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      checkingRef.current = false;
    }
  }, []);

  // Quiet background check on app mount (offline errors swallowed silently)
  useEffect(() => {
    void checkNow({ silent: true });
  }, [checkNow]);

  const openUrl = useCallback(async (url: string) => {
    setActionError(null);
    try {
      await openExternalUrl(url);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const startDownload = useCallback(async () => {
    const current = infoRef.current;
    if (!current || downloadingRef.current || installingRef.current) return;

    if (!current.downloadUrl || !current.assetName) {
      await openUrl(current.releaseUrl);
      return;
    }

    downloadingRef.current = true;
    setDownloadStatus("downloading");
    setDownloadError(null);
    setInstallError(null);
    setInstallResult(null);
    setInstalling(false);
    installingRef.current = false;
    setActionError(null);
    setDownloadedFile(null);
    setDownloadProgress({
      downloadedBytes: 0,
      totalBytes: current.assetSize,
      percent: 0,
    });

    let downloaded: UpdateDownloadResult;
    try {
      downloaded = await downloadUpdate(current.downloadUrl, current.assetName);
      setDownloadedFile(downloaded);
      setDownloadProgress({
        downloadedBytes: downloaded.sizeBytes,
        totalBytes: downloaded.sizeBytes,
        percent: 100,
      });
      setDownloadStatus("done");
    } catch (err) {
      setDownloadStatus("error");
      setDownloadError(err instanceof Error ? err.message : String(err));
      downloadingRef.current = false;
      return;
    }

    // Automatically trigger in-place installation immediately after download completes
    installingRef.current = true;
    setInstalling(true);
    try {
      const result = await installUpdate(downloaded.filePath);
      setInstallResult(result);
      if (!result.willExit) {
        installingRef.current = false;
        setInstalling(false);
      }
    } catch (err) {
      setInstallError(err instanceof Error ? err.message : String(err));
      installingRef.current = false;
      setInstalling(false);
    } finally {
      downloadingRef.current = false;
    }
  }, [openUrl]);

  const openInstaller = useCallback(async () => {
    const file = downloadedRef.current;
    if (!file) return;
    setActionError(null);
    try {
      await openDownloadedFile(file.filePath);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const revealInstaller = useCallback(async () => {
    const file = downloadedRef.current;
    if (!file) return;
    setActionError(null);
    try {
      await revealInExplorer(file.filePath);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  return {
    status,
    info,
    checkError,
    downloadStatus,
    downloadProgress,
    downloadedFile,
    downloadError,
    installing,
    installResult,
    installError,
    actionError,
    checkNow,
    startDownload,
    openInstaller,
    revealInstaller,
    openUrl,
  };
}
