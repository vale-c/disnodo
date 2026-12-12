export function backgroundTaskNotice(name: string, open: (() => void) | undefined) {
  return {
    tone: 'done' as const,
    text: `Started ${name} in the background.`,
    ...(open && { action: { id: 'open', title: 'Open', run: open } }),
  };
}
