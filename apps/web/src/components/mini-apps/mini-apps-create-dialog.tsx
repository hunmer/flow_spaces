'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { sdk } from '@/lib/sdk';
import { miniAppPreviewUrl } from '@/lib/mini-app-preview';
import { getApiErrorStatus, readApiErrorMessage } from '@/lib/api-error';
import { Switch } from '@/components/base/switch/switch';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Loader2 } from 'lucide-react';

interface MiniAppCreateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function MiniAppCreateDialog({ open, onOpenChange }: MiniAppCreateDialogProps) {
  const t = useTranslations('mini-apps');
  const [allowCollaboration, setAllowCollaboration] = useState(false);
  const [requireLogin, setRequireLogin] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [type, setType] = useState<'react' | 'html'>('react');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');

  const handleCreate = async () => {
    const trimmed = name.trim();
    if (!trimmed || creating) return;
    setCreating(true);
    try {
      const project = await sdk.miniApp.create({ name: trimmed, type, requireLogin, allowCollaboration, description: description.trim() || undefined });
      setError('');
      onOpenChange(false);
      setName('');
      setDescription('');
      setType('react');
      setRequireLogin(false);
      setAllowCollaboration(false);
      window.open(miniAppPreviewUrl(project.id), '_blank');
    } catch (e: unknown) {
      if (getApiErrorStatus(e) === 409) {
        setError(t('create.nameExists'));
      } else {
        setError(readApiErrorMessage(e));
      }
    } finally {
      setCreating(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleCreate();
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('create.title')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label>{t('create.name')}</Label>
            <Input
              placeholder={t('create.namePlaceholder')}
              value={name}
              onChange={(e) => { setName(e.target.value); setError(''); }}
              onKeyDown={handleKeyDown}
              disabled={creating}
              autoFocus
            />
            {error && <p className="text-xs text-destructive">{error}</p>}
          </div>
          <div className="space-y-2">
            <Label>{t('create.description')}</Label>
            <Textarea
              placeholder={t('create.descriptionPlaceholder')}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              disabled={creating}
            />
          </div>
          <div className="space-y-2">
            <Label>{t('create.type')}</Label>
            <Select value={type} onValueChange={(v) => setType(v as 'react' | 'html')} disabled={creating}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="react">React</SelectItem>
                <SelectItem value="html">HTML</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Switch size="sm" isSelected={requireLogin} onChange={setRequireLogin} isDisabled={creating}>
            {t('edit.requireLogin')}
          </Switch>
          <Switch size="sm" isSelected={allowCollaboration} onChange={setAllowCollaboration} isDisabled={creating}>
            {t('edit.allowCollaboration')}
          </Switch>
        </div>
        <DialogFooter>
          <Button onClick={handleCreate} disabled={!name.trim() || creating}>
            {creating && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            {t('create.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
