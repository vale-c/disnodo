import { Menu } from '@base-ui/react/menu';
import { Check, Monitor, Scan, Smartphone, Tablet } from 'lucide-react';
import { useCallback, type ReactNode } from 'react';
import { viewports, viewportWidths, type Viewport, type ViewportFrame } from '@shared/preview';
import type { WorkspaceId } from '@shared/workspace';
import { useStored } from '../useStored';
import menuStyles from '../ui/RowMenu.module.css';
import styles from './RunPane.module.css';

const storageKey = 'disnodo:preview-viewports';

const titles: Record<Viewport, string> = {
  fit: 'Fit',
  mobile: 'Mobile',
  tablet: 'Tablet',
  desktop: 'Desktop',
};

const icons: Record<Viewport, ReactNode> = {
  fit: <Scan />,
  mobile: <Smartphone />,
  tablet: <Tablet />,
  desktop: <Monitor />,
};

export function useViewport(
  workspaceId: WorkspaceId | undefined,
): [Viewport, (viewport: Viewport) => void] {
  const [all, setAll] = useStored<Partial<Record<WorkspaceId, Viewport>>>(
    localStorage,
    storageKey,
    {},
  );
  const stored = workspaceId ? all[workspaceId] : undefined;
  const viewport = stored && viewports.includes(stored) ? stored : 'fit';
  const choose = useCallback(
    (next: Viewport) => {
      if (workspaceId) setAll((current) => ({ ...current, [workspaceId]: next }));
    },
    [workspaceId, setAll],
  );
  return [viewport, choose];
}

interface ViewportMenuProps {
  readonly viewport: Viewport;
  readonly frame: ViewportFrame | undefined;
  readonly onChange: (viewport: Viewport) => void;
  readonly onOpenChange: (open: boolean) => void;
}

export function ViewportMenu({ viewport, frame, onChange, onOpenChange }: ViewportMenuProps) {
  const zoom = frame?.bounds.zoom ?? 1;
  const size = frame && `${frame.width} × ${frame.height}`;
  const scale = zoom < 1 ? `${Math.round(zoom * 100)}%` : undefined;
  const label = `Viewport: ${titles[viewport]}${size ? `, ${size}` : ''}${scale ? ` at ${scale}` : ''}`;
  return (
    <Menu.Root onOpenChange={onOpenChange}>
      <Menu.Trigger
        className={styles.viewport}
        aria-label={label}
        title={label}
        data-active={viewport === 'fit' ? undefined : ''}
      >
        {icons[viewport]}
        {viewport !== 'fit' && frame && (
          <span className={styles.viewportSize}>
            {frame.width}
            {scale && <span className={styles.viewportScale}>{scale}</span>}
          </span>
        )}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className={menuStyles.positioner} align="end" sideOffset={4}>
          <Menu.Popup className={menuStyles.popup}>
            <Menu.RadioGroup
              value={viewport}
              onValueChange={(value: Viewport) => {
                onChange(value);
              }}
            >
              {viewports.map((each) => (
                <Menu.RadioItem
                  key={each}
                  value={each}
                  closeOnClick
                  className={`${menuStyles.item} ${styles.viewportItem}`}
                >
                  <span className={styles.viewportCheck}>
                    <Menu.RadioItemIndicator>
                      <Check />
                    </Menu.RadioItemIndicator>
                  </span>
                  {titles[each]}
                  <span className={styles.viewportWidth}>
                    {each === 'fit' ? 'pane' : viewportWidths[each]}
                  </span>
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
