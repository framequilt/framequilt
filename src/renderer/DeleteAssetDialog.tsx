import { useTranslation } from 'react-i18next';
import { ConfirmDialog } from './ConfirmDialog';
import type { AssetUse } from './state/assets';

type Props = { name: string; uses: AssetUse[]; onConfirm: () => void; onCancel: () => void };

/** Asks before deleting an image that slides use, naming what each slide loses. Mounted only while the question is open. */
export const DeleteAssetDialog = ({ name, uses, onConfirm, onCancel }: Props) => {
  const { t, i18n } = useTranslation();
  const list = new Intl.ListFormat(i18n.language, { type: 'conjunction' });
  const losses = (use: AssetUse): string =>
    list.format([
      ...(use.layers > 0 ? [t('uploads.delete.layers', { count: use.layers })] : []),
      ...(use.screenshots > 0 ? [t('uploads.delete.screenshots', { count: use.screenshots })] : []),
      ...(use.background ? [t('uploads.delete.background')] : []),
    ]);

  return (
    <ConfirmDialog title={t('uploads.delete.title', { name })} confirm={t('uploads.delete.confirm')} onConfirm={onConfirm} onCancel={onCancel}>
      <p>{t('uploads.delete.usedOn', { count: uses.length })}</p>
      <ul className="delete-asset-uses">
        {uses.map((use) => (
          <li key={use.slideId}>
            <span className="delete-asset-slide">{use.slideName}</span>
            <span className="delete-asset-loss">{losses(use)}</span>
          </li>
        ))}
      </ul>
      <p className="confirm-note">{t('uploads.delete.undo')}</p>
    </ConfirmDialog>
  );
};
