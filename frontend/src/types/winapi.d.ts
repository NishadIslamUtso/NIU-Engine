export interface WinApi {
  winMinimize?: () => void;
  winToggleMaximize?: () => Promise<boolean>;
  winClose?: () => void;
  winIsMaximized?: () => Promise<boolean>;
  winToggleFullscreen?: () => Promise<boolean>;
  netInfo?: () => Promise<{ host: string | null; client: string | null }>;
  onWinMaximized?: (cb: (m: boolean) => void) => () => void;
}