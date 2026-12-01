import { BackIcon } from '../icons.tsx';
import { NotesPanel, useCampaign } from './NotesPanel.tsx';

/** A campaign's notes: the DM's handouts and session notes, anyone's campaign notes, and what's shared with you. */
export function CampaignNotesPage({ campaignId, noteId, onBack }: { campaignId: number; noteId: number | null; onBack: () => void }) {
  const campaign = useCampaign(campaignId);
  return (
    <section className="roster notes-page" aria-labelledby="notes-title">
      <button type="button" className="link-button back-link" onClick={onBack}>
        <BackIcon /> My characters
      </button>
      <header className="roster-head">
        <h1 id="notes-title">{campaign ? `${campaign.name}: notes` : 'Campaign notes'}</h1>
      </header>
      <p className="hint intro">
        {campaign?.role === 'dm'
          ? 'Prepare handouts, maps and secrets here, then share each one with the right players when the moment comes.'
          : 'Notes for the whole campaign. Your character’s own notes are on its sheet, under Notes.'}
      </p>
      <NotesPanel key={`${campaignId}-${noteId}`} scope={{ campaignId }} sharedIn={campaignId} openId={noteId} />
    </section>
  );
}
