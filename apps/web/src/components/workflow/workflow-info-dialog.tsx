'use client';

import { useState, useEffect } from 'react';
import { useTranslations, getTranslator } from 'next-intl';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { TagInput } from '@/components/common/tag-input';
import { AvatarUploader } from '@/components/common/avatar-uploader';
import { Switch } from '@/components/ui/switch';
import { ScrollFade, useScrollFade } from '@/components/foundations/scroll-fade/scroll-fade';
import { workflowApi, workflowFolderApi } from '@/lib/workflow-api';
import { copyToClipboard } from '@/lib/utils';
import type { Workflow, WorkflowFolder, WorkflowNode } from '@flow-spaces/shared';

interface WorkflowInfoDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workflow: Workflow | null;
  onSave: (updates: Partial<Workflow> & { smartCreate?: boolean }) => void | Promise<void>;
  /** 是否显示「复制工作流信息」按钮，仅在编辑已有工作流时为 true（默认 true） */
  showCopyInfo?: boolean;
  /** 是否启用「智能创建」入口（仅创建新工作流的特定入口传入 true） */
  enableSmartCreate?: boolean;
}

function buildWorkflowFolderPath(
  folders: WorkflowFolder[],
  folderId: string | null | undefined,
  workflowName: string,
): string {
  const folderMap = new Map(folders.map(folder => [folder.id, folder]));
  const segments: string[] = [workflowName];
  const visited = new Set<string>();
  let currentId = folderId ?? null;

  while (currentId) {
    if (visited.has(currentId)) break;
    visited.add(currentId);
    const folder = folderMap.get(currentId);
    if (!folder) break;
    segments.unshift(folder.name);
    currentId = folder.parentId;
  }

  return `/${segments.join('/')}`;
}

function formatNodeJson(nodes: WorkflowNode[]): string {
  if (nodes.length === 0) return '[]';
  return JSON.stringify(
    nodes.map(({ position: _position, ...node }) => node),
    null,
    2,
  );
}

function buildWorkflowInfoText(
  workflow: Workflow,
  untitled: string,
  workflowPath: string,
): string {
  const startNodes = workflow.nodes.filter(node => node.type === 'start');
  const endNodes = workflow.nodes.filter(node => node.type === 'end');
  const workflowName = workflow.name || untitled;
  const t = getTranslator('workflows.infoDialog');

  return [
    t('copyPath'),
    workflowPath,
    '',
    t('copyId'),
    workflow.id,
    '',
    t('copyName'),
    workflowName,
    '',
    t('copyDescriptionLabel'),
    workflow.description?.trim() || t('copyNone'),
    '',
    t('copyStartParams'),
    formatNodeJson(startNodes),
    '',
    t('copyEndParams'),
    formatNodeJson(endNodes),
  ].join('\n');
}

function limitField(saved: number | undefined, fallback: number) {
  return { enabled: !!saved, value: String(saved || fallback) };
}

type LimitField = ReturnType<typeof limitField>;

function invalidLimit(field: LimitField) {
  return field.enabled && (!Number.isSafeInteger(Number(field.value)) || Number(field.value) < 1);
}

function RunLimit({ label, hint, unit, field, onChange }: {
  label: string;
  hint: string;
  unit: string;
  field: LimitField;
  onChange: (field: LimitField) => void;
}) {
  return (
    <div className="flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <div className="text-caption-1-medium">{label}</div>
        <div className="text-caption-1-regular text-muted-foreground">{hint}</div>
      </div>
      {field.enabled && (
        <label className="flex items-center gap-1 text-caption-1-regular">
          <Input
            type="number" min={1} step={1} required
            aria-label={label + ' (' + unit + ')'}
            aria-invalid={invalidLimit(field)}
            className="h-8 w-20 text-body-regular"
            value={field.value}
            onChange={event => onChange({ ...field, value: event.target.value })}
          />
          {unit}
        </label>
      )}
      <Switch aria-label={label} checked={field.enabled} onCheckedChange={enabled => onChange({ ...field, enabled })} />
    </div>
  );
}

export function WorkflowInfoDialog({ open, onOpenChange, workflow, onSave, showCopyInfo = true, enableSmartCreate = false }: WorkflowInfoDialogProps) {
  const t = useTranslations('workflows.infoDialog');
  const fade = useScrollFade();
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [published, setPublished] = useState(false);
  const [parallel, setParallel] = useState(() => limitField(undefined, 1));
  const [interval, setIntervalField] = useState(() => limitField(undefined, 15));
  const invalid = invalidLimit(parallel) || invalidLimit(interval);
  const [smartCreate, setSmartCreate] = useState(false);
  const [copied, setCopied] = useState(false);
  const [folders, setFolders] = useState<WorkflowFolder[]>([]);
  const [workflowPath, setWorkflowPath] = useState('');

  useEffect(() => {
    if (workflow) {
      setName(workflow.name || '');
      setIcon(workflow.icon || '');
      setAvatarUrl('');
      setDescription(workflow.description || '');
      setTags(workflow.tags || []);
      setPublished(workflow.published ?? false);
    } else {
      setPublished(false);
    }
    setParallel(limitField(workflow?.executionLimits?.maxConcurrentRuns, 1));
    setIntervalField(limitField(workflow?.executionLimits?.startIntervalSeconds, 15));
    // 每次打开重置智能创建选项
    setSmartCreate(false);
  }, [workflow, open]);

  useEffect(() => {
    if (!copied) return undefined;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    if (!open || !workflow) return undefined;

    let cancelled = false;
    Promise.all([
      workflowFolderApi.list().catch(() => [] as WorkflowFolder[]),
      workflowApi.getPath(workflow.id).catch(() => ({ path: '' })),
    ])
      .then(([nextFolders, workflowPathResult]) => {
        if (cancelled) return;
        setFolders(nextFolders);
        setWorkflowPath(workflowPathResult.path);
      })
      .catch(() => {
        if (cancelled) return;
        setFolders([]);
        setWorkflowPath('');
      });

    return () => {
      cancelled = true;
    };
  }, [open, workflow]);

  const handleSave = async () => {
    await Promise.resolve(onSave({
      name: name.trim() || t('untitled'),
      icon: icon || undefined,
      description: description.trim() || undefined,
      tags: tags.length > 0 ? tags : undefined,
      published,
      executionLimits: {
        maxConcurrentRuns: parallel.enabled ? Number(parallel.value) : undefined,
        startIntervalSeconds: interval.enabled ? Number(interval.value) : undefined,
      },
      smartCreate: enableSmartCreate ? smartCreate : undefined,
    }));
    onOpenChange(false);
  };

  const handleCopyWorkflowInfo = async () => {
    if (!workflow) return;
    try {
      const finalWorkflowPath = workflowPath || buildWorkflowFolderPath(folders, workflow.folderId, workflow.name || t('untitled'));
      await copyToClipboard(buildWorkflowInfoText(workflow, t('untitled'), finalWorkflowPath));
      setCopied(true);
      toast.success(t('copySuccess'));
    } catch {
      toast.error(t('copyFailed'));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <div className="flex items-center justify-between gap-3">
            <DialogTitle>{t('title')}</DialogTitle>
            {showCopyInfo && workflow && (
              <Button variant="outline" size="sm" className="h-8 gap-1.5 me-5" onClick={handleCopyWorkflowInfo}>
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? t('copied') : t('copyInfo')}
              </Button>
            )}
          </div>
        </DialogHeader>

        <div className="relative min-h-0">
          <ScrollFade progress={fade.progress} surfaceClassName="from-background-full" />
          <div className="h-full space-y-4 overflow-y-auto overscroll-contain px-1 py-2" onScroll={fade.onScroll}>
            <div className="flex justify-center">
              <AvatarUploader
                name={name}
                avatarUrl={avatarUrl}
                icon={icon}
                onAvatarUrlChange={setAvatarUrl}
                onIconChange={setIcon}
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-caption-1-medium text-muted-foreground">{t('nameLabel')}</label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('namePlaceholder')}
                className="h-8 text-body-regular"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-caption-1-medium text-muted-foreground">{t('descriptionLabel')}</label>
              <Textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t('descriptionPlaceholder')}
                className="text-body-regular min-h-[60px] resize-none"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-caption-1-medium text-muted-foreground">{t('tagsLabel')}</label>
              <TagInput
                value={tags}
                onChange={setTags}
                placeholder={t('tagPlaceholder')}
                addLabel={t('addTag')}
              />
            </div>

            <div className="space-y-3 rounded-3xl border border-border-button-default p-3">
              <RunLimit label={t('parallelLabel')} hint={t('parallelHint')} unit={t('runs')}
                field={parallel} onChange={setParallel} />
              <RunLimit label={t('intervalLabel')} hint={t('intervalHint')} unit={t('seconds')}
                field={interval} onChange={setIntervalField} />
              {invalid && <p role="alert" className="text-caption-1-regular text-destructive">{t('invalidLimit')}</p>}
            </div>

            <div className="flex items-center justify-between gap-3 rounded-md border border-border/60 px-3 py-2">
              <div className="min-w-0">
                <div className="text-caption-1-medium">{t('publishedLabel')}</div>
                <div className="text-[11px] text-muted-foreground">{t('publishedHint')}</div>
              </div>
              <Switch checked={published} onCheckedChange={setPublished} />
            </div>

            {enableSmartCreate && (
              <label className="flex items-center gap-2 rounded-md border border-primary/30 bg-primary/5 px-3 py-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={smartCreate}
                  onChange={(e) => setSmartCreate(e.target.checked)}
                  className="h-3.5 w-3.5"
                />
                <div className="min-w-0">
                  <div className="text-caption-1-medium">{t('smartCreateLabel')}</div>
                  <div className="text-[11px] text-muted-foreground">{t('smartCreateHint')}</div>
                </div>
              </label>
            )}
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t('cancel')}</Button>
          <Button disabled={invalid} onClick={handleSave}>{t('save')}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
