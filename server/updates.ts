// What the server needs to know about updates. The desktop app does the work: see desktop/updater.ts.
export interface UpdateStatus {
  /** The new version. */
  version: string;
  /** `manual`: the app cannot replace itself, it can only open the download. */
  stage: 'available' | 'manual' | 'downloading' | 'ready' | 'failed';
  /** While downloading, from 0 to 100. */
  percent: number;
}
export interface Updater {
  version: string;
  /** Null when the app is up to date, or could not check. */
  status: () => UpdateStatus | null;
  install: () => void;
}
