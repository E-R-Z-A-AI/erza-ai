import { useState } from 'react';
import { PageHeader } from '../../shared/ui.tsx';
import { takeOpenApp } from './openApp.ts';
import { ServicesPanel } from './ServicesPanel.tsx';

export function AppsView() {
  const [initial] = useState(takeOpenApp);
  return (
    <div className="space-y-6">
      <PageHeader title="Apps" sub="Connect your accounts once (Gmail, Slack, GitHub and more), then any workflow step can send, post or read with them. Sign-ins stay in ERZA's vault." />
      <ServicesPanel initial={initial} />
    </div>
  );
}
