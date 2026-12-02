// One notebook page: its title and rich-text content. Yours: a full editor that saves as you go.
// Shared with you: the same page, read-only, updating live when its author changes it.
import { EditorContent, useEditor, type Editor, type JSONContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { BackgroundColor, Color, FontSize, TextStyle } from '@tiptap/extension-text-style';
import TextAlign from '@tiptap/extension-text-align';
import Highlight from '@tiptap/extension-highlight';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import { CharacterCount, Placeholder } from '@tiptap/extensions';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { notebook as api, type Page, type PageDoc, type PageSummary } from '../api.ts';
import { useLive } from '../live.ts';
import { imagesFrom, savePicture } from '../pictures.ts';
import { Callout, NoteImage, type CalloutTone } from './extensions.tsx';
import { Menu } from './Menu.tsx';
import {
  AlignCenterIcon,
  AlignLeftIcon,
  AlignRightIcon,
  CheckIcon,
  ChecklistIcon,
  ClearFormatIcon,
  ImageIcon,
  InfoIcon,
  LinkIcon,
  QuoteIcon,
  RedoIcon,
  SparkleIcon,
  TableIcon,
  UndoIcon,
  WarningIcon,
} from '../icons.tsx';

const SAVE_DELAY_MS = 800;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

const extensions = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
    link: { openOnClick: false, autolink: true, HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' } },
  }),
  TextStyle,
  Color,
  FontSize,
  BackgroundColor,
  Highlight.configure({ multicolor: true }),
  TextAlign.configure({ types: ['heading', 'paragraph'] }),
  TaskList,
  TaskItem.configure({ nested: true }),
  TableKit.configure({ table: { resizable: true } }),
  Placeholder.configure({
    placeholder: ({ node }) => (node.type.name === 'heading' ? 'Heading' : 'Type, or press / for headings, lists, tables, pictures…'),
  }),
  CharacterCount,
  NoteImage,
  Callout,
];

export function PageEditor({ pageId, editable, onSaved }: { pageId: number; editable: boolean; onSaved: (s: PageSummary) => void }) {
  const [page, setPage] = useState<Page | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api.page(pageId).then(
      (p) => {
        setPage(p);
        setError(null);
      },
      (e) => setError(message(e)),
    );
  }, [pageId]);
  useEffect(load, [load]);

  if (error) return <p className="error">{error}</p>;
  if (!page) return <p className="page-message">Opening the page…</p>;
  return <PageBody page={page} editable={editable} onSaved={onSaved} reload={load} />;
}

function PageBody({ page, editable, onSaved, reload }: { page: Page; editable: boolean; onSaved: (s: PageSummary) => void; reload: () => void }) {
  const [title, setTitle] = useState(page.title);
  const [status, setStatus] = useState<'saved' | 'saving' | 'error'>('saved');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState(page.updatedAt);
  const fileInput = useRef<HTMLInputElement>(null);

  // Saving: debounced, one at a time, always the latest.
  const latest = useRef({ title: page.title, content: page.content as PageDoc });
  const savedJson = useRef(JSON.stringify(latest.current));
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    chain.current = chain.current.then(async () => {
      const now = latest.current;
      const json = JSON.stringify(now);
      if (json === savedJson.current) return;
      setStatus('saving');
      try {
        const summary = await api.savePage(page.id, now.title, now.content);
        savedJson.current = json;
        setStatus('saved');
        setError(null);
        setUpdatedAt(summary.updatedAt);
        onSavedRef.current(summary);
      } catch (e) {
        setStatus('error');
        setError(message(e));
      }
    });
    return chain.current;
  }, [page.id]);

  const schedule = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), SAVE_DELAY_MS);
  }, [flush]);
  useEffect(() => () => void flush(), [flush]);

  const editor = useEditor({
    extensions,
    content: page.content as JSONContent,
    editable,
    shouldRerenderOnTransaction: true,
    editorProps: {
      attributes: { class: 'prose', spellcheck: 'true' },
      handlePaste: (view, event) => {
        const files = event.clipboardData ? imagesFrom(event.clipboardData.items) : [];
        if (!files.length || !editable) return false;
        event.preventDefault();
        void addPictures(files, view.state.selection.from);
        return true;
      },
      handleDrop: (view, event, _slice, moved) => {
        if (moved || !editable) return false;
        const files = event.dataTransfer ? imagesFrom(event.dataTransfer.files) : [];
        if (!files.length) return false;
        event.preventDefault();
        const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
        void addPictures(files, pos);
        return true;
      },
    },
    onUpdate: ({ editor: ed }) => {
      latest.current = { ...latest.current, content: ed.getJSON() as PageDoc };
      schedule();
    },
  });

  // Pictures go in as they're saved, at the cursor (or where they were dropped).
  async function addPictures(files: File[], pos?: number) {
    try {
      for (const [i, f] of files.entries()) {
        setBusy(files.length > 1 ? `Adding picture ${i + 1} of ${files.length}…` : 'Adding picture…');
        const id = await savePicture(f);
        editorRef.current?.chain().focus().insertNoteImage({ id }, i === 0 ? pos : undefined).run();
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  }
  const editorRef = useRef<Editor | null>(null);
  editorRef.current = editor;

  // Someone else's page: follow their changes live.
  useLive((e) => {
    if (editable || e.type !== 'notebook') return;
    if (e.pageId === page.id) {
      api.page(page.id).then(
        (p) => {
          setTitle(p.title);
          setUpdatedAt(p.updatedAt);
          editorRef.current?.commands.setContent(p.content as JSONContent, { emitUpdate: false });
          void api.markRead(p.id).catch(() => {});
        },
        () => reload(),
      );
    }
  });

  if (!editor) return null;
  const words = editor.storage.characterCount?.words?.() ?? 0;

  return (
    <article className="pg">
      {editable ? (
        <input
          className="pg-title"
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
            latest.current = { ...latest.current, title: e.target.value };
            schedule();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              editor.commands.focus('start');
            }
          }}
          placeholder="Untitled page"
          aria-label="Page title"
          maxLength={120}
        />
      ) : (
        <h2 className="pg-title">{title || 'Untitled page'}</h2>
      )}
      <div className="pg-meta">
        {!editable && page.authorName && <span>By {page.authorName}</span>}
        <span>Edited {formatWhen(updatedAt)}</span>
        <span>
          {words} {words === 1 ? 'word' : 'words'}
        </span>
        {editable && (
          <span className={`pg-status ${busy ? 'saving' : status}`} role="status">
            {busy ?? (status === 'saving' ? 'Saving…' : status === 'error' ? 'Not saved' : 'Saved')}
          </span>
        )}
        {!editable && <span>Read only</span>}
      </div>
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      {editable && <Toolbar editor={editor} onPicture={() => fileInput.current?.click()} />}
      <EditorContent editor={editor} />
      {editable && <SlashMenu editor={editor} onPicture={() => fileInput.current?.click()} />}
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          void addPictures(imagesFrom(e.target.files ?? new DataTransfer().files));
          e.target.value = '';
        }}
      />
    </article>
  );
}

function formatWhen(sqlTime: string): string {
  const d = new Date(`${sqlTime.replace(' ', 'T')}Z`);
  if (Number.isNaN(d.getTime())) return sqlTime;
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 24 * 60) return `${Math.round(mins / 60)} h ago`;
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

// ---------------------------------------------------------------- toolbar

const TEXT_COLORS = ['#eeece8', '#a9aeb7', '#e5483f', '#ef8a3c', '#e8b84a', '#4dbb7a', '#34b8b0', '#6aa8ee', '#a98ae9', '#e36fa8'];
const MARKER_COLORS = ['#e8b84a66', '#e5483f55', '#4dbb7a55', '#34b8b055', '#6aa8ee55', '#a98ae955', '#e36fa855', '#ef8a3c55'];
const SIZES = ['12px', '14px', '16px', '18px', '20px', '24px', '28px', '32px', '40px'];

function Toolbar({ editor, onPicture }: { editor: Editor; onPicture: () => void }) {
  const chain = () => editor.chain().focus();
  const btn = (label: React.ReactNode, title: string, run: () => void, active = false, disabled = false) => (
    <button
      type="button"
      className="tb"
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={run}
    >
      {label}
    </button>
  );
  const block = editor.isActive('heading', { level: 1 })
    ? 'h1'
    : editor.isActive('heading', { level: 2 })
      ? 'h2'
      : editor.isActive('heading', { level: 3 })
        ? 'h3'
        : editor.isActive('codeBlock')
          ? 'code'
          : 'p';
  const size = (editor.getAttributes('textStyle').fontSize as string | undefined) ?? '';
  const inTable = editor.isActive('table');

  return (
    <div className="pg-toolbar" role="toolbar" aria-label="Formatting">
      {btn(<UndoIcon />, 'Undo (Ctrl+Z)', () => chain().undo().run(), false, !editor.can().undo())}
      {btn(<RedoIcon />, 'Redo (Ctrl+Y)', () => chain().redo().run(), false, !editor.can().redo())}
      <span className="sep" />
      <select
        className="tb-select"
        value={block}
        aria-label="Text style"
        onChange={(e) => {
          const v = e.target.value;
          if (v === 'p') chain().setParagraph().run();
          else if (v === 'code') chain().toggleCodeBlock().run();
          else chain().toggleHeading({ level: Number(v[1]) as 1 | 2 | 3 }).run();
        }}
      >
        <option value="p">Text</option>
        <option value="h1">Heading 1</option>
        <option value="h2">Heading 2</option>
        <option value="h3">Heading 3</option>
        <option value="code">Code</option>
      </select>
      <select
        className="tb-select"
        value={size}
        aria-label="Text size"
        onChange={(e) => (e.target.value ? chain().setFontSize(e.target.value).run() : chain().unsetFontSize().run())}
      >
        <option value="">Size</option>
        {SIZES.map((s) => (
          <option key={s} value={s}>
            {parseInt(s, 10)}
          </option>
        ))}
      </select>
      <span className="sep" />
      {btn(<b>B</b>, 'Bold (Ctrl+B)', () => chain().toggleBold().run(), editor.isActive('bold'))}
      {btn(<i>I</i>, 'Italic (Ctrl+I)', () => chain().toggleItalic().run(), editor.isActive('italic'))}
      {btn(<u>U</u>, 'Underline (Ctrl+U)', () => chain().toggleUnderline().run(), editor.isActive('underline'))}
      {btn(<s>S</s>, 'Strikethrough', () => chain().toggleStrike().run(), editor.isActive('strike'))}
      <Menu label="Text colour" buttonClassName="tb" icon={<span style={{ borderBottom: `3px solid ${editor.getAttributes('textStyle').color ?? '#eeece8'}` }}>A</span>}>
        {(close) => (
          <div className="tb-colors">
            <button type="button" className="tb-color none" aria-label="Default colour" onClick={() => (chain().unsetColor().run(), close())} />
            {TEXT_COLORS.map((c) => (
              <button key={c} type="button" className="tb-color" style={{ background: c }} aria-label={`Colour ${c}`} onClick={() => (chain().setColor(c).run(), close())} />
            ))}
          </div>
        )}
      </Menu>
      <Menu label="Highlight" buttonClassName="tb" icon={<span style={{ background: '#e8b84a66', padding: '0 0.2rem' }}>H</span>}>
        {(close) => (
          <div className="tb-colors">
            <button type="button" className="tb-color none" aria-label="No highlight" onClick={() => (chain().unsetHighlight().run(), close())} />
            {MARKER_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                className="tb-color"
                style={{ background: c }}
                aria-label={`Highlight ${c}`}
                onClick={() => (chain().toggleHighlight({ color: c }).run(), close())}
              />
            ))}
          </div>
        )}
      </Menu>
      <span className="sep" />
      {btn(<AlignLeftIcon />, 'Align left', () => chain().setTextAlign('left').run(), editor.isActive({ textAlign: 'left' }))}
      {btn(<AlignCenterIcon />, 'Centre', () => chain().setTextAlign('center').run(), editor.isActive({ textAlign: 'center' }))}
      {btn(<AlignRightIcon />, 'Align right', () => chain().setTextAlign('right').run(), editor.isActive({ textAlign: 'right' }))}
      <span className="sep" />
      {btn('•', 'Bullet list', () => chain().toggleBulletList().run(), editor.isActive('bulletList'))}
      {btn('1.', 'Numbered list', () => chain().toggleOrderedList().run(), editor.isActive('orderedList'))}
      {btn(<ChecklistIcon />, 'Checklist', () => chain().toggleTaskList().run(), editor.isActive('taskList'))}
      {btn(<QuoteIcon />, 'Quote', () => chain().toggleBlockquote().run(), editor.isActive('blockquote'))}
      <Menu label="Callout box" buttonClassName="tb" icon={<InfoIcon />}>
        {(close) => (
          <>
            {(['info', 'warning', 'secret', 'success'] as CalloutTone[]).map((t) => (
              <button key={t} type="button" onClick={() => (chain().toggleCallout(t).run(), close())}>
                {{ info: <><InfoIcon /> Note</>, warning: <><WarningIcon /> Warning</>, secret: <><SparkleIcon /> Secret</>, success: <><CheckIcon /> Done</> }[t]}
              </button>
            ))}
          </>
        )}
      </Menu>
      {btn('―', 'Divider', () => chain().setHorizontalRule().run())}
      <span className="sep" />
      {btn(<ImageIcon />, 'Insert pictures (or paste / drop them anywhere)', onPicture)}
      <Menu label="Table" buttonClassName="tb" icon={<TableIcon />}>
        {(close) =>
          inTable ? (
            <>
              <button type="button" onClick={() => (chain().addRowAfter().run(), close())}>Add row below</button>
              <button type="button" onClick={() => (chain().addColumnAfter().run(), close())}>Add column right</button>
              <button type="button" onClick={() => (chain().deleteRow().run(), close())}>Delete row</button>
              <button type="button" onClick={() => (chain().deleteColumn().run(), close())}>Delete column</button>
              <button type="button" onClick={() => (chain().toggleHeaderRow().run(), close())}>Header row on / off</button>
              <button type="button" onClick={() => (chain().mergeOrSplit().run(), close())}>Merge / split cells</button>
              <button type="button" className="danger" onClick={() => (chain().deleteTable().run(), close())}>
                Delete table
              </button>
            </>
          ) : (
            <>
              {[
                [2, 2],
                [3, 3],
                [4, 3],
                [3, 5],
              ].map(([cols, rows]) => (
                <button key={`${cols}x${rows}`} type="button" onClick={() => (chain().insertTable({ rows, cols, withHeaderRow: true }).run(), close())}>
                  {cols} × {rows} table
                </button>
              ))}
            </>
          )
        }
      </Menu>
      {btn(
        <LinkIcon />,
        'Link',
        () => {
          const prev = editor.getAttributes('link').href as string | undefined;
          const url = window.prompt('Link address (leave empty to remove the link):', prev ?? 'https://');
          if (url === null) return;
          if (!url.trim() || url.trim() === 'https://') chain().extendMarkRange('link').unsetLink().run();
          else chain().extendMarkRange('link').setLink({ href: url.trim() }).run();
        },
        editor.isActive('link'),
      )}
      {btn(<ClearFormatIcon />, 'Clear formatting', () => chain().unsetAllMarks().clearNodes().run())}
    </div>
  );
}

// ---------------------------------------------------------------- the "/" menu

interface SlashItem {
  icon: ReactNode;
  label: string;
  hint: string;
  keywords: string;
  run: (e: Editor) => void;
}

function slashItems(onPicture: () => void): SlashItem[] {
  return [
    { icon: 'H1', label: 'Heading 1', hint: 'Big section title', keywords: 'h1 title', run: (e) => e.chain().focus().setHeading({ level: 1 }).run() },
    { icon: 'H2', label: 'Heading 2', hint: 'Medium heading', keywords: 'h2 subtitle', run: (e) => e.chain().focus().setHeading({ level: 2 }).run() },
    { icon: 'H3', label: 'Heading 3', hint: 'Small heading', keywords: 'h3', run: (e) => e.chain().focus().setHeading({ level: 3 }).run() },
    { icon: '•', label: 'Bullet list', hint: 'A simple list', keywords: 'ul unordered', run: (e) => e.chain().focus().toggleBulletList().run() },
    { icon: '1.', label: 'Numbered list', hint: '1, 2, 3…', keywords: 'ol ordered', run: (e) => e.chain().focus().toggleOrderedList().run() },
    { icon: <ChecklistIcon />, label: 'Checklist', hint: 'Tick things off', keywords: 'todo task check', run: (e) => e.chain().focus().toggleTaskList().run() },
    { icon: <ImageIcon />, label: 'Picture', hint: 'From a file (or paste one)', keywords: 'image map photo', run: () => onPicture() },
    { icon: <TableIcon />, label: 'Table', hint: '3 × 3, with a header row', keywords: 'grid', run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
    { icon: <InfoIcon />, label: 'Note box', hint: 'A blue callout', keywords: 'callout info', run: (e) => e.chain().focus().toggleCallout('info').run() },
    { icon: <WarningIcon />, label: 'Warning box', hint: 'An orange callout', keywords: 'callout danger', run: (e) => e.chain().focus().toggleCallout('warning').run() },
    { icon: <SparkleIcon />, label: 'Secret box', hint: 'A purple callout', keywords: 'callout dm hidden', run: (e) => e.chain().focus().toggleCallout('secret').run() },
    { icon: <QuoteIcon />, label: 'Quote', hint: 'Someone said…', keywords: 'blockquote letter', run: (e) => e.chain().focus().toggleBlockquote().run() },
    { icon: '―', label: 'Divider', hint: 'A line across', keywords: 'hr rule separator', run: (e) => e.chain().focus().setHorizontalRule().run() },
    { icon: '{}', label: 'Code', hint: 'Fixed-width text', keywords: 'pre monospace', run: (e) => e.chain().focus().toggleCodeBlock().run() },
  ];
}

/** Type "/" at the start of a line for a quick-insert menu (arrows, Enter, Escape). */
function SlashMenu({ editor, onPicture }: { editor: Editor; onPicture: () => void }) {
  const [state, setState] = useState<{ query: string; from: number; top: number; left: number } | null>(null);
  const [index, setIndex] = useState(0);
  const items = slashItems(onPicture);
  const shown = state ? items.filter((i) => `${i.label} ${i.keywords}`.toLowerCase().includes(state.query.toLowerCase())) : [];
  const ref = useRef({ state, shown, index });
  ref.current = { state, shown, index };

  useEffect(() => {
    const check = () => {
      const { $from, empty } = editor.state.selection;
      const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '￼');
      const m = empty ? /(?:^|\s)\/([\w ]{0,20})$/.exec(before) : null;
      if (!m || $from.parent.type.name === 'codeBlock') return setState(null);
      const from = $from.pos - m[1].length - 1;
      const at = editor.view.coordsAtPos($from.pos);
      setState((s) => (s && s.from === from && s.query === m[1] ? s : { query: m[1], from, top: at.bottom + 6, left: at.left }));
    };
    editor.on('transaction', check);
    return () => {
      editor.off('transaction', check);
    };
  }, [editor]);
  useEffect(() => setIndex(0), [state?.query]);

  const choose = useCallback(
    (item: SlashItem) => {
      const s = ref.current.state;
      if (!s) return;
      editor.chain().focus().deleteRange({ from: s.from, to: editor.state.selection.from }).run();
      setState(null);
      item.run(editor);
    },
    [editor],
  );

  useEffect(() => {
    const dom = editor.view.dom;
    const onKey = (e: KeyboardEvent) => {
      const { state: s, shown: list, index: i } = ref.current;
      if (!s || list.length === 0) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        setIndex((i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length);
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        e.stopPropagation();
        choose(list[i]);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setState(null);
      }
    };
    dom.addEventListener('keydown', onKey, true);
    return () => dom.removeEventListener('keydown', onKey, true);
  }, [editor, choose]);

  if (!state || shown.length === 0) return null;
  return (
    <div className="slash-menu" role="listbox" aria-label="Insert" style={{ top: state.top, left: state.left }}>
      {shown.map((item, i) => (
        <button
          key={item.label}
          type="button"
          role="option"
          aria-selected={i === index}
          onMouseDown={(e) => e.preventDefault()}
          onMouseEnter={() => setIndex(i)}
          onClick={() => choose(item)}
        >
          <span className="slash-icon">{item.icon}</span>
          <span>
            {item.label}
            <br />
            <span className="hint">{item.hint}</span>
          </span>
        </button>
      ))}
    </div>
  );
}
