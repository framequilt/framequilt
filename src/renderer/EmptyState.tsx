import type { LucideIcon } from 'lucide-react';

type Props = { icon: LucideIcon; title: string; body: string };

export const EmptyState = ({ icon: Icon, title, body }: Props) => (
  <div className="empty-state">
    <Icon className="empty-state-icon" size={20} strokeWidth={1.75} />
    <p className="empty-state-title">{title}</p>
    <p className="empty-state-body">{body}</p>
  </div>
);
