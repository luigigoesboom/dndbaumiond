import { useEffect, useState } from 'react';
import { CharacterBuilder } from './builder/CharacterBuilder.tsx';
import { CharacterList } from './CharacterList.tsx';
import { ClassInfoPage } from './ClassInfoPage.tsx';
import { CustomClasses, CustomSpells, CustomSubclasses } from './JsonLibraryPage.tsx';
import { ScreenshotReader } from './ScreenshotReader.tsx';
import { CampaignNotesPage, CharacterNotebookPage } from './notes/CampaignNotesPage.tsx';
import { NoteToasts } from './notes/NoteToasts.tsx';
import { PartyScreen } from './party/PartyScreen.tsx';
import { RollProvider } from './roll/RollContext.tsx';
import { SessionGate } from './session.tsx';
import { Updater } from './Updater.tsx';
import { RollLog } from './roll/RollLog.tsx';
import { CharacterSheet } from './sheet/CharacterSheet.tsx';

// Minimal hash routing: "#/character/12", "#/classes", anything else shows the list.
type Route =
  | { page: 'list' }
  | { page: 'classes' }
  | { page: 'spells' }
  | { page: 'subclasses' }
  | { page: 'read' }
  | { page: 'info'; id: number | null }
  | { page: 'notes'; campaignId: number; sectionId: number | null }
  | { page: 'notebook'; characterId: number }
  | { page: 'new'; campaignId: number | null }
  | { page: 'party'; campaignId: number }
  | { page: 'character'; id: number };

function readRoute(): Route {
  const hash = window.location.hash;
  const match = /^#\/character\/(\d+)$/.exec(hash);
  if (match) return { page: 'character', id: Number(match[1]) };
  if (hash === '#/classes') return { page: 'classes' };
  if (hash === '#/spells') return { page: 'spells' };
  if (hash === '#/subclasses') return { page: 'subclasses' };
  if (hash === '#/read') return { page: 'read' };
  const notes = /^#\/campaign\/(\d+)\/notes(?:\/(\d+))?$/.exec(hash);
  if (notes) return { page: 'notes', campaignId: Number(notes[1]), sectionId: notes[2] ? Number(notes[2]) : null };
  const partyRoute = /^#\/campaign\/(\d+)\/party$/.exec(hash);
  if (partyRoute) return { page: 'party', campaignId: Number(partyRoute[1]) };
  const fresh = /^#\/new(?:\/campaign\/(\d+))?$/.exec(hash);
  if (fresh) return { page: 'new', campaignId: fresh[1] ? Number(fresh[1]) : null };
  const book = /^#\/character\/(\d+)\/notebook$/.exec(hash);
  if (book) return { page: 'notebook', characterId: Number(book[1]) };
  const info = /^#\/info(?:\/(\d+))?$/.exec(hash);
  if (info) return { page: 'info', id: info[1] ? Number(info[1]) : null };
  return { page: 'list' };
}

const go = (hash: string) => {
  window.location.hash = hash;
};

export function App() {
  const [route, setRoute] = useState(readRoute);

  useEffect(() => {
    const onHashChange = () => setRoute(readRoute());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  return (
    <>
    <Updater />
    <SessionGate>
      <RollProvider>
        <div className="app">
          <main className="main">
            {route.page === 'character' ? (
              <CharacterSheet key={route.id} id={route.id} onBack={() => go('')} />
            ) : route.page === 'classes' ? (
              <CustomClasses onBack={() => go('')} />
            ) : route.page === 'spells' ? (
              <CustomSpells onBack={() => go('')} />
            ) : route.page === 'subclasses' ? (
              <CustomSubclasses onBack={() => go('')} />
            ) : route.page === 'read' ? (
              <ScreenshotReader onBack={() => go('')} />
            ) : route.page === 'notes' ? (
              <CampaignNotesPage key={route.campaignId} campaignId={route.campaignId} sectionId={route.sectionId} onBack={() => go('')} />
            ) : route.page === 'party' ? (
              <PartyScreen key={route.campaignId} campaignId={route.campaignId} onBack={() => go('')} />
            ) : route.page === 'new' ? (
              <CharacterBuilder campaignId={route.campaignId} onCreated={(id) => go(`/character/${id}`)} onCancel={() => go('')} />
            ) : route.page === 'notebook' ? (
              <CharacterNotebookPage key={route.characterId} characterId={route.characterId} onBack={() => go(`/character/${route.characterId}`)} />
            ) : route.page === 'info' ? (
              <ClassInfoPage id={route.id} onBack={() => go('')} onOpen={(id) => go(id === null ? '/info' : `/info/${id}`)} />
            ) : (
              <CharacterList
                onOpen={(id) => go(`/character/${id}`)}
                onClasses={() => go('/classes')}
                onSpells={() => go('/spells')}
                onSubclasses={() => go('/subclasses')}
                onRead={() => go('/read')}
                onInfo={() => go('/info')}
                onNotes={(campaignId) => go(`/campaign/${campaignId}/notes`)}
                onParty={(campaignId) => go(`/campaign/${campaignId}/party`)}
                onNew={(campaignId) => go(campaignId === null ? '/new' : `/new/campaign/${campaignId}`)}
              />
            )}
          </main>
          {route.page === 'character' && <RollLog />}
          <NoteToasts />
        </div>
      </RollProvider>
    </SessionGate>
    </>
  );
}
