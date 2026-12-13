export type UpdateState =
  | { readonly kind: 'disabled' | 'manual' | 'idle' | 'checking' | 'up-to-date' }
  | { readonly kind: 'available' | 'ready' | 'restarting'; readonly version: string }
  | { readonly kind: 'downloading'; readonly version: string; readonly percent: number }
  | ({ readonly kind: 'failed'; readonly message: string } & (
      | { readonly action: 'check' }
      | { readonly action: 'download' | 'restart'; readonly version: string }
    ));
