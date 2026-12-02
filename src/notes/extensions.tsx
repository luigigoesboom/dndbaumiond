// The notebook editor's own pieces: pictures inside the text, and callout boxes.
import { mergeAttributes, Node, NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { CenterBlockIcon, ExpandIcon, FloatLeftIcon, FloatRightIcon, FullWidthIcon, PencilIcon, TrashIcon } from '../icons.tsx';
import { loadImage } from '../pictures.ts';

export type ImageAlign = 'left' | 'center' | 'right' | 'full';
export type CalloutTone = 'info' | 'warning' | 'secret' | 'success';

declare module '@tiptap/react' {
  interface Commands<ReturnType> {
    noteImage: {
      /** Inserts a picture (by image id) at the selection, or at `pos`. */
      insertNoteImage: (attrs: { id: number; width?: number | null; align?: ImageAlign }, pos?: number) => ReturnType;
    };
    callout: {
      toggleCallout: (tone?: CalloutTone) => ReturnType;
      setCalloutTone: (tone: CalloutTone) => ReturnType;
    };
  }
}

/**
 * A picture inside the text. Stores only the image id (pictures live in the images table, so the
 * server can check who may see them); drag to move, drag the corner to resize, float it left or
 * right so text wraps around it, add a caption.
 */
export const NoteImage = Node.create({
  name: 'noteImage',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      id: {
        default: null,
        parseHTML: (el) => Number(el.getAttribute('data-id')) || null,
        renderHTML: (a) => ({ 'data-id': a.id }),
      },
      width: {
        default: null,
        parseHTML: (el) => Number(el.getAttribute('data-width')) || null,
        renderHTML: (a) => (a.width ? { 'data-width': a.width } : {}),
      },
      align: {
        default: 'center',
        parseHTML: (el) => el.getAttribute('data-align') || 'center',
        renderHTML: (a) => ({ 'data-align': a.align }),
      },
      caption: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-caption') || '',
        renderHTML: (a) => (a.caption ? { 'data-caption': a.caption } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'figure[data-note-image]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['figure', mergeAttributes({ 'data-note-image': '' }, HTMLAttributes)];
  },

  addNodeView() {
    return ReactNodeViewRenderer(NoteImageView);
  },

  addCommands() {
    return {
      insertNoteImage:
        (attrs, pos) =>
        ({ commands }) => {
          const node = { type: this.name, attrs: { align: 'center', width: null, ...attrs } };
          return pos === undefined ? commands.insertContent(node) : commands.insertContentAt(pos, node);
        },
    };
  },
});

function NoteImageView({ node, updateAttributes, deleteNode, selected, editor }: NodeViewProps) {
  const { id, width, align, caption } = node.attrs as { id: number | null; width: number | null; align: ImageAlign; caption: string };
  const [src, setSrc] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const frame = useRef<HTMLElement>(null);
  const viewer = useRef<HTMLDialogElement>(null);
  const editable = editor.isEditable;

  useEffect(() => {
    if (id === null) return;
    let live = true;
    loadImage(id).then(
      (url) => live && setSrc(url),
      () => live && setMissing(true),
    );
    return () => {
      live = false;
    };
  }, [id]);

  // Drag the corner to resize (kept between 80 px and the page width).
  function startResize(e: PointerEvent) {
    e.preventDefault();
    e.stopPropagation();
    const el = frame.current;
    if (!el) return;
    const startX = e.clientX;
    const startW = el.getBoundingClientRect().width;
    const max = el.parentElement?.getBoundingClientRect().width ?? 2000;
    const move = (ev: globalThis.PointerEvent) => {
      const w = Math.round(Math.max(80, Math.min(max, startW + ev.clientX - startX)));
      el.style.width = `${w}px`;
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      updateAttributes({ width: Math.round(el.getBoundingClientRect().width), align: align === 'full' ? 'center' : align });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  const style = align === 'full' ? undefined : { width: width ? `${width}px` : align === 'center' ? 'min(100%, 32rem)' : 'min(45%, 18rem)' };
  const tool = (label: ReactNode, title: string, on: () => void, pressed?: boolean) => (
    <button type="button" className="tb" title={title} aria-label={title} aria-pressed={pressed} onMouseDown={(e) => e.preventDefault()} onClick={on}>
      {label}
    </button>
  );

  return (
    <NodeViewWrapper as="figure" ref={frame} className={`note-image${selected ? ' selected' : ''}`} data-align={align} style={style} data-drag-handle="">
      {src ? (
        <img
          src={src}
          alt={caption || ''}
          draggable={false}
          onDoubleClick={() => viewer.current?.showModal()}
          onClick={() => {
            if (!editable) viewer.current?.showModal();
          }}
        />
      ) : (
        <span className="note-image-missing">{missing ? 'This picture isn’t available' : 'Loading picture…'}</span>
      )}
      {editable && (
        <>
          <span className="note-image-tools" contentEditable={false}>
            {tool(<FloatLeftIcon />, 'Float left, text wraps around it', () => updateAttributes({ align: 'left' }), align === 'left')}
            {tool(<CenterBlockIcon />, 'Centre', () => updateAttributes({ align: 'center' }), align === 'center')}
            {tool(<FloatRightIcon />, 'Float right, text wraps around it', () => updateAttributes({ align: 'right' }), align === 'right')}
            {tool(<FullWidthIcon />, 'Full width', () => updateAttributes({ align: 'full', width: null }), align === 'full')}
            {tool(<PencilIcon />, 'Caption', () => {
              const next = window.prompt('Caption (leave empty for none):', caption);
              if (next !== null) updateAttributes({ caption: next.trim() });
            })}
            {tool(<ExpandIcon />, 'View full size', () => viewer.current?.showModal())}
            {tool(<TrashIcon />, 'Remove picture', () => deleteNode())}
          </span>
          <span className="note-image-resize" onPointerDown={startResize} title="Drag to resize" contentEditable={false} />
        </>
      )}
      {caption && <figcaption>{caption}</figcaption>}
      <dialog ref={viewer} className="picture-viewer" onClick={() => viewer.current?.close()} aria-label={caption || 'Picture, full size'}>
        {src && <img src={src} alt={caption || ''} />}
      </dialog>
    </NodeViewWrapper>
  );
}

const TONES: CalloutTone[] = ['info', 'warning', 'secret', 'success'];

/** A coloured box around a few paragraphs: info, warning, secret or success. */
export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      tone: {
        default: 'info',
        parseHTML: (el) => (TONES.includes(el.getAttribute('data-tone') as CalloutTone) ? el.getAttribute('data-tone') : 'info'),
        renderHTML: (a) => ({ 'data-tone': a.tone }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-callout]', contentElement: '.callout-content' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes({ 'data-callout': '', class: 'callout' }, HTMLAttributes), ['div', { class: 'callout-content' }, 0]];
  },

  addNodeView() {
    return ReactNodeViewRenderer(CalloutView);
  },

  addCommands() {
    return {
      toggleCallout:
        (tone = 'info') =>
        ({ commands, editor }) =>
          editor.isActive(this.name) ? commands.lift(this.name) : commands.wrapIn(this.name, { tone }),
      setCalloutTone:
        (tone) =>
        ({ commands }) =>
          commands.updateAttributes(this.name, { tone }),
    };
  },
});

const TONE_LABEL: Record<CalloutTone, string> = { info: 'Note', warning: 'Warning', secret: 'Secret', success: 'Done' };

function CalloutView({ node, updateAttributes, editor }: NodeViewProps) {
  const tone = node.attrs.tone as CalloutTone;
  return (
    <NodeViewWrapper className="callout" data-tone={tone}>
      <NodeViewContent className="callout-content" />
      {editor.isEditable && (
        <select
          className="callout-tone"
          contentEditable={false}
          value={tone}
          onChange={(e) => updateAttributes({ tone: e.target.value })}
          aria-label="Callout kind"
        >
          {TONES.map((t) => (
            <option key={t} value={t}>
              {TONE_LABEL[t]}
            </option>
          ))}
        </select>
      )}
    </NodeViewWrapper>
  );
}
