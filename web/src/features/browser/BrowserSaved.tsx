import { useState } from 'react';
import { Details } from '../../shared/ui.tsx';
import { ProfilesSection } from './ProfilesSection.tsx';
import { SignInsSection } from './SignInsSection.tsx';
import { SitesSection } from './SitesSection.tsx';

// Read only once opened, so a closed sheet asks for nothing.
export function BrowserSaved({ projectId }: { projectId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Details label="Saved profiles, sign-ins and site rules" open={open} onToggle={setOpen}>
      {open && <><ProfilesSection projectId={projectId} /><SignInsSection projectId={projectId} /><SitesSection projectId={projectId} /></>}
    </Details>
  );
}
