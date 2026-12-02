// A campaign's initiative page: the tracker, run by the DM and followed live by everyone in the
// campaign. (The party's characters are loaded only to put them into the fight by name.)
import { useCallback, useEffect, useState } from 'react';
import { party as partyApi, type PartyMember } from '../api.ts';
import { BackIcon } from '../icons.tsx';
import { useLive } from '../live.ts';
import { useCampaign } from '../notes/NotesPanel.tsx';
import { InitiativeTracker } from './InitiativeTracker.tsx';

export function PartyScreen({ campaignId, onBack }: { campaignId: number; onBack: () => void }) {
  const campaign = useCampaign(campaignId);
  const [members, setMembers] = useState<PartyMember[]>([]);

  const load = useCallback(() => {
    partyApi.get(campaignId).then(setMembers, () => {});
  }, [campaignId]);
  useEffect(load, [load]);
  useLive((e) => {
    if (e.type === 'refresh') load();
  });

  return (
    <section className="party-page" aria-labelledby="party-title">
      <button type="button" className="link-button back-link" onClick={onBack}>
        <BackIcon /> My characters
      </button>
      <header className="party-head">
        <h1 id="party-title">{campaign ? `${campaign.name}: initiative` : 'Initiative'}</h1>
        <p className="hint">
          {campaign?.role === 'dm'
            ? 'Start a fight, add monsters, roll, and step through the turns. Everyone in the campaign follows along live.'
            : 'The turn order of the current fight, kept by the DM.'}
        </p>
      </header>
      <InitiativeTracker campaignId={campaignId} isDm={campaign?.role === 'dm'} members={members} />
    </section>
  );
}
