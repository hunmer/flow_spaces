'use client';

import { Package, PackagePlus, Store } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Avatar } from '@/components/base/avatar/avatar';
import { loadAuthenticatedImage } from '@/lib/authenticated-image';
import { pluginIconSource, type PluginIconSource } from '@/lib/plugin-icon';
import { cn } from '@/lib/utils';

function usePluginIconUrl(source: PluginIconSource) {
  const path = source.type === 'plugin' ? source.path : undefined;
  const [image, setImage] = useState<{ path: string; url: string }>();
  useEffect(() => {
    setImage(undefined);
    if (path) return loadAuthenticatedImage(path, url => setImage({ path, url }));
  }, [path]);
  if (source.type === 'url') return source.url;
  return image?.path === path ? image?.url : undefined;
}

export function PluginAvatar({ plugin }: { plugin: { id: string; name: string; iconPath?: string } }) {
  const url = usePluginIconUrl(pluginIconSource(plugin));
  return (
    <Avatar
      size="xs"
      src={url}
      alt={plugin.name}
      initials={plugin.name.charAt(0).toUpperCase()}
      className="ring-2 ring-background-primary-default"
    />
  );
}

export function PluginIcon({ source, className }: { source: PluginIconSource; className?: string }) {
  const [failed, setFailed] = useState(false);
  const url = usePluginIconUrl(source);
  const sizeClassName = className ?? 'h-8 w-8';
  const fallbackClassName = 'h-3/4 w-3/4 text-muted-foreground';

  useEffect(() => {
    setFailed(false);
  }, [url]);

  if (url && !failed) {
    return (
      <img
        src={url}
        alt=""
        className={cn(sizeClassName, 'object-contain')}
        onError={() => setFailed(true)}
      />
    );
  }

  const icon = source.type === 'builtin'
    ? (source.variant === 'store' ? <Store className={fallbackClassName} /> : <PackagePlus className={fallbackClassName} />)
    : <Package className={fallbackClassName} />;

  return <span className={cn('inline-flex items-center justify-center', sizeClassName)}>{icon}</span>;
}
