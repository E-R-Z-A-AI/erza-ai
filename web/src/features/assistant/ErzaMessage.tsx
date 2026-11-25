import type { ReactNode } from 'react';
import { cx } from '../../shared/ui.tsx';
import './conversation.css';

export function ErzaMessage({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('msg-in max-w-[90%] self-start rounded-[16px_16px_16px_4px] bg-bubble px-[15px] py-[11px] text-body text-ink max-[760px]:max-w-full', className)}>{children}</div>;
}
