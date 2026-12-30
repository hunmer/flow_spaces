import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { RiContrast2Line, RiMoonLine, RiRefreshLine, RiSunLine } from '@remixicon/react';
import { Button } from '@/components/ui/button';
import type { useMiniAppTheme } from '@/stores/mini-app-theme';
import { cx } from '@/utils/cx';

interface MiniAppPreviewHeaderProps {
  title?: string;
  theme?: ReturnType<typeof useMiniAppTheme>;
  onReload: () => void;
  reloading: boolean;
  start?: ReactNode;
  toolbarExtra?: ReactNode;
  viewControls?: ReactNode;
  children?: ReactNode;
}

export function MiniAppPreviewHeader({
  title, theme, onReload, reloading, start, toolbarExtra, viewControls, children,
}: MiniAppPreviewHeaderProps) {
  const t = useTranslations('mini-apps.preview');
  const ThemeIcon = theme && { follow: RiContrast2Line, light: RiSunLine, dark: RiMoonLine }[theme.mode];
  const themeLabel = theme && t(`theme.${theme.mode}`);
  return (
    <header className="relative isolate z-40 flex shrink-0 items-center gap-2 border-b border-separator-border bg-background-primary-default/80 px-3 py-1.5 backdrop-blur-sm">
      <div className="flex min-w-16 flex-1 items-center gap-2 empty:min-w-0">{start}</div>
      <h1 className="max-w-[60%] truncate text-center text-body-medium" title={title}>{title}</h1>
      <div className="flex flex-1 items-center justify-end gap-1">
        {toolbarExtra}
        {ThemeIcon && (
          <Button variant="ghost" size="icon" className="size-7" onClick={theme.cycle}
            title={themeLabel} aria-label={themeLabel}>
            <ThemeIcon className="size-4" />
          </Button>
        )}
        {viewControls}
        <Button variant="ghost" size="icon" className="size-7" disabled={reloading}
          onClick={onReload} title={t('reload')} aria-label={t('reload')}>
          <RiRefreshLine className={cx('size-4', reloading && 'animate-spin')} />
        </Button>
        {children}
      </div>
    </header>
  );
}
