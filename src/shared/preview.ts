export interface PreviewState {
  /** The service the preview should show, or null when none is running. */
  readonly target: string | null;
  /** The page currently loaded, which may differ from the target after in-app navigation. */
  readonly url: string | null;
  readonly title: string;
  readonly loading: boolean;
  /** Why the last load failed, if it did. */
  readonly error: string | null;
}

/** Placement of the native preview view, in window coordinates (CSS pixels). */
export interface PreviewBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
