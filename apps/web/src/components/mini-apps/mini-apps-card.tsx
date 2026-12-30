'use client';

import { useEffect, useMemo, useState } from 'react';
import { RiComputerLine, RiEyeLine, RiSettings3Line } from '@remixicon/react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import type { MiniAppProject } from '@flow-spaces/sdk';
import { cn } from '@/lib/utils';
import { Chip } from '@/components/base/badges/chip';
import { Pencil, Copy, Trash2, MoreVertical, Download, Share2, FolderOpen, Check } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { ShareDialog } from '@/components/common/share-dialog';
import { MiniAppEditDialog } from './mini-apps-edit-dialog';
import { MiniAppStoreDetailDialog } from './mini-apps-store-detail';
import { AgentIcon } from '@/components/common/agent-icon';
import { FeatureCard } from '@/components/ui/feature-card';
import { SandboxViewDialog } from '@/components/workflow/plugin-view-dialog';
import { fetchWithAuth } from '@/lib/auth';
import { sdk } from '@/lib/sdk';
import { PluginAvatar } from '@/components/workflow/workflow-plugin-icon';
import { miniAppPreviewUrl } from '@/lib/mini-app-preview';
import { loadAuthenticatedImage } from '@/lib/authenticated-image';
import { loadMiniAppBackground } from '@/lib/mini-app-background';
import { miniAppShortcutIcon } from '@/lib/mini-app-shortcut-icon';

export type SharedMiniApp = Pick<MiniAppProject, 'id' | 'name' | 'icon' | 'tags' | 'avatarUrl' | 'backgroundUrl'> & { href: string; hasAdminView?: boolean };

async function requestAdminView(id: string, action?: string, params?: unknown) {
  const response = await fetchWithAuth('/api/shares/mini-apps/' + encodeURIComponent(id) + '/admin-view', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, params }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error || response.statusText);
  return data;
}

export function MiniAppAdminView({ project }: { project: { id: string; name: string } }) {
  const t = useTranslations('workflows.pluginCard');
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" title={t('view')} aria-label={t('view')} onClick={() => setOpen(true)}
      className="absolute end-2 top-2 z-20 flex size-8 items-center justify-center rounded-lg border border-border-button-default bg-background-primary text-text-secondary hover:bg-background-secondary focus-visible:ring-2 focus-visible:ring-border-focus-ring">
      <RiSettings3Line className="size-4" />
    </button>
    {open && <SandboxViewDialog id={project.id} name={project.name} request={requestAdminView} onOpenChange={setOpen} />}
  </>;
}

interface WorkspaceCardProps {
  readOnly?: false;
  project: MiniAppProject;
  onDelete: (id: string) => void;
  onDuplicate?: (id: string) => void;
  onUpdated?: (project: MiniAppProject) => void;
  /** 全部插件清单（由父组件加载，用于展示已启用插件的图标） */
  allPlugins?: { id: string; name: string; iconPath?: string }[];
  /** 选择模式：点击卡片切换选中，左上角显示 checkbox，隐藏右上角操作菜单 */
  selectable?: boolean;
  selected?: boolean;
  onToggleSelect?: () => void;
}

type MiniAppCardProps = WorkspaceCardProps | { readOnly: true; project: SharedMiniApp };

export function MiniAppCard(props: MiniAppCardProps) {
  const { project, readOnly } = props;
  const workspace = readOnly ? undefined : props;
  const { onDuplicate, allPlugins, selectable, selected, onToggleSelect } = workspace ?? {};
  const t = useTranslations('mini-apps');
  const plugin = useTranslations('workflows.pluginCard');
  const avatarUrl = workspace?.project.avatarUrl
    ? sdk.miniApp.getAvatarUrl(project.id, workspace.project.dirName)
    : undefined;
  const shortcutApi = typeof window === 'undefined' ? undefined : (window as typeof window & {
    electronAPI?: { miniApps?: { createDesktopShortcut: (project: { id: string; name: string; iconBuffer: ArrayBuffer }) => Promise<void> } };
  }).electronAPI?.miniApps;
  const [creatingShortcut, setCreatingShortcut] = useState(false);
  const handleCreateShortcut = async () => {
    if (!shortcutApi || creatingShortcut) return;
    setCreatingShortcut(true);
    try {
      const iconBuffer = await miniAppShortcutIcon(project.name, project.icon,
        avatarUrl);
      await shortcutApi.createDesktopShortcut({ id: project.id, name: project.name, iconBuffer });
      toast.success(t('card.shortcutCreated'));
    } catch {
      toast.error(t('card.shortcutFailed'));
    } finally {
      setCreatingShortcut(false);
    }
  };
  const [viewOpen, setViewOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);


  const handleExportZip = async () => {
    const blob = await sdk.miniApp.exportZip(project.id);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(project.name || 'project').replace(/[\\/:*?"<>|]/g, '_').trim()}.zip`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRevealFolder = () => sdk.miniApp.revealFolder(project.id);

  const enabledPluginAvatars = useMemo(() => {
    const ids = workspace?.project.enabledPlugins;
    if (!ids?.length || !allPlugins?.length) return [];
    const enabledSet = new Set(ids);
    return allPlugins.filter(p => enabledSet.has(p.id));
  }, [workspace?.project.enabledPlugins, allPlugins]);

  const [sharedAvatar, setSharedAvatar] = useState<string>();
  const [loadedBackground, setLoadedBackground] = useState<string>();
  const [backgroundPreview, setBackgroundPreview] = useState<string>();
  useEffect(() => {
    setBackgroundPreview(undefined);
    if (!readOnly) return loadMiniAppBackground(project, setLoadedBackground);
    setSharedAvatar(undefined);
    setLoadedBackground(undefined);
    const releaseAvatar = project.avatarUrl && loadAuthenticatedImage(project.avatarUrl, setSharedAvatar);
    const releaseBackground = project.backgroundUrl && loadAuthenticatedImage(project.backgroundUrl, setLoadedBackground);
    return () => {
      if (releaseAvatar) releaseAvatar();
      if (releaseBackground) releaseBackground();
    };
  }, [project, readOnly]);
  const backgroundUrl = backgroundPreview ?? loadedBackground;
  const hasBackground = !!backgroundUrl;

  return (
    <>
      <FeatureCard
        backgroundImage={backgroundUrl}
        color="blue"
        className={cn(
          "cursor-pointer aspect-[16/9]",
          selected && "ring-2 ring-primary ring-offset-2 ring-offset-background",
        )}
        onClick={readOnly ? undefined : selectable ? onToggleSelect : () => window.open(miniAppPreviewUrl(project.id), '_blank')}
      >
        {/* 选择模式：左上角 checkbox */}
        {selectable && (
          <div className="absolute top-2 left-2 z-20" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              aria-pressed={!!selected}
              onClick={onToggleSelect}
              className={cn(
                "flex items-center justify-center h-5 w-5 rounded border transition-colors cursor-pointer",
                selected
                  ? "bg-primary border-primary text-primary-foreground"
                  : hasBackground
                    ? "bg-black/30 border-white/60 text-transparent hover:bg-black/50"
                    : "bg-background/80 border-border-button-default hover:bg-accent",
              )}
            >
              <Check className="h-3 w-3" />
            </button>
          </div>
        )}

        {/* Dropdown menu (top-right) — 选择模式下隐藏（候选未登记，编辑/删除无意义） */}
        {workspace && !selectable && (
        <div className="absolute top-2 right-2 z-20 opacity-0 group-hover:opacity-100 transition-opacity" onClick={(e) => e.stopPropagation()}>
          <DropdownMenu>
            <DropdownMenuTrigger className={cn(
              "inline-flex items-center justify-center rounded-md h-7 w-7 cursor-pointer transition-colors",
              hasBackground ? "hover:bg-black/30 text-white" : "hover:bg-accent text-foreground"
            )}>
              <MoreVertical className="h-3.5 w-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={(e) => { e.stopPropagation(); setDetailOpen(true); }}>
                <RiEyeLine className="size-3.5 me-2" /> {t('store.viewDetail')}
              </DropdownMenuItem>
              {workspace.project.adminView && workspace.project.enabled !== false && (
                <DropdownMenuItem onClick={(e) => { e.stopPropagation(); setViewOpen(true); }}>
                  <RiSettings3Line className="size-3.5 me-2" /> {plugin('view')}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={(e) => { e.stopPropagation(); setEditOpen(true); }}>
                <Pencil className="h-3.5 w-3.5 mr-2" /> {t('card.edit')}
              </DropdownMenuItem>
              {onDuplicate && (
                <DropdownMenuItem onClick={() => onDuplicate(project.id)}>
                  <Copy className="h-3.5 w-3.5 mr-2" /> {t('card.duplicate')}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setDeleteOpen(true)}>
                <Trash2 className="h-3.5 w-3.5 mr-2" /> {t(workspace.project.localPath ? 'card.unlink' : 'card.delete')}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={handleExportZip}>
                <Download className="h-3.5 w-3.5 mr-2" /> {t('card.exportZip')}
              </DropdownMenuItem>
              {shortcutApi && (
                <DropdownMenuItem disabled={creatingShortcut} onClick={handleCreateShortcut}>
                  <RiComputerLine className="size-3.5 me-2" /> {t('card.createDesktopShortcut')}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={handleRevealFolder}>
                <FolderOpen className="h-3.5 w-3.5 mr-2" /> {t('card.revealFolder')}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={(e) => { e.stopPropagation(); setShareOpen(true); }}>
                <Share2 className="h-3.5 w-3.5 mr-2" /> {t('card.share')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        )}

        {/* Horizontal content: icon + info */}
        <div className="flex h-full items-center gap-3 p-3">
          <AgentIcon
            name={project.name}
            avatarUrl={readOnly ? sharedAvatar : avatarUrl}
            icon={project.icon}
            bordered={false}
            textSize="text-2xl"
            rounded="rounded-xl"
            className="size-14 shrink-0 transition-transform duration-200 group-hover:scale-110"
          />
          <div className="flex-1 min-w-0 flex flex-col justify-center gap-1">
            {/* Name + type chip */}
            <div className="flex items-center gap-2 min-w-0">
              <p className={cn("text-sm font-medium truncate", hasBackground && "text-white")}>{project.name}</p>
              {workspace?.project.enabled === false && <Chip color="rose" className="shrink-0">{t('card.disabled')}</Chip>}
            </div>

            {/* Tags + Plugin icons — always render row for consistent height */}
            <div className="flex items-center gap-2 flex-wrap min-h-[22px]">
              {project.tags && project.tags.length > 0 ? (
                <div className="flex gap-1">
                  {project.tags.slice(0, 2).map(tag => (
                    <span
                      key={tag}
                      className={cn(
                        "text-[10px] px-1.5 py-0.5 rounded",
                        hasBackground ? "bg-white/20 text-white/90" : "bg-muted text-muted-foreground"
                      )}
                    >
                      {tag}
                    </span>
                  ))}
                  {project.tags.length > 2 && (
                    <span className={cn(
                      "text-[10px]",
                      hasBackground ? "text-white/70" : "text-muted-foreground"
                    )}>
                      +{project.tags.length - 2}
                    </span>
                  )}
                </div>
              ) : (
                <span className={cn(
                  "text-[10px]",
                  hasBackground ? "text-white/50" : "text-muted-foreground/50"
                )}>
                  —
                </span>
              )}
              {enabledPluginAvatars.length > 0 && (
                /* base 无 AvatarGroup：flex -space-x 叠放多个 base Avatar */
                <div className="flex -space-x-2">
                  {enabledPluginAvatars.map(plugin => (
                    <PluginAvatar key={plugin.id} plugin={plugin} />
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </FeatureCard>

      {workspace && <>
        {viewOpen && <SandboxViewDialog id={project.id} name={project.name} request={requestAdminView} onOpenChange={setViewOpen} />}
        {detailOpen && (
          <MiniAppStoreDetailDialog
            item={workspace.project}
            local={{ avatarUrl, backgroundUrl, createdAt: workspace.project.createdAt }}
            onClose={() => setDetailOpen(false)}
          />
        )}
        <ShareDialog open={shareOpen} onOpenChange={setShareOpen} title={project.name} kind="miniapp" id={project.id} requireLogin={workspace.project.requireLogin} enableAgents={workspace.project.enableAgents} />
        <MiniAppEditDialog
          project={workspace.project}
          backgroundUrl={backgroundUrl}
          onBackgroundChange={setBackgroundPreview}
          open={editOpen}
          onOpenChange={setEditOpen}
          onUpdated={workspace.onUpdated}
        />
        <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t(workspace.project.localPath ? 'card.unlinkTitle' : 'card.deleteTitle')}</AlertDialogTitle>
              <AlertDialogDescription>
                {t(workspace.project.localPath ? 'card.unlinkConfirm' : 'card.deleteConfirm', { name: project.name })}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t('card.cancel')}</AlertDialogCancel>
              <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" onClick={() => workspace.onDelete(project.id)}>
                {t(workspace.project.localPath ? 'card.unlink' : 'card.delete')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </>}
    </>
  );
}
