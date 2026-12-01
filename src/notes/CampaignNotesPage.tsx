import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { BackIcon } from '../icons.tsx';
import { Notebook, useCampaign } from './NotesPanel.tsx';

/** Your notebook in a campaign (the DM's handouts live here), plus sections shared with you there. */
export function CampaignNotesPage({ campaignId, sectionId, onBack }: { campaignId: number; sectionId: number | null; onBack: () => void }) {
  const campaign = useCampaign(campaignId);
  return (
    <section className="roster notes-page" aria-labelledby="notes-title">
      <button type="button" className="link-button back-link" onClick={onBack}>
        <BackIcon /> My characters
      </button>
      <header className="roster-head">
        <h1 id="notes-title">{campaign ? `${campaign.name}: notebook` : 'Campaign notebook'}</h1>
      </header>
      <p className="hint intro">
        {campaign?.role === 'dm'
          ? 'Prepare handouts, maps and secrets here, then share a section with the right players when the moment comes.'
          : 'Your notes for the whole campaign, and everything shared with you in it. Your character’s own notebook is on its sheet, under Notes.'}
      </p>
      <Notebook key={`${campaignId}-${sectionId}`} scope={{ campaignId }} initialSection={sectionId} dm={campaign?.role === 'dm'} />
    </section>
  );
}

/** A character's notebook on its own page, full width. */
export function CharacterNotebookPage({ characterId, onBack }: { characterId: number; onBack: () => void }) {
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    api.get(characterId).then(
      (r) => setName(r.data.name),
      () => {},
    );
  }, [characterId]);
  return (
    <section className="roster notes-page" aria-labelledby="notes-title">
      <button type="button" className="link-button back-link" onClick={onBack}>
        <BackIcon /> Back to the sheet
      </button>
      <header className="roster-head">
        <h1 id="notes-title">{name ? `${name}: notebook` : 'Notebook'}</h1>
      </header>
      <Notebook scope={{ characterId }} />
    </section>
  );
}
