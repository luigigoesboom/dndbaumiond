// Live updates from the server (server/src/live.rs): one WebSocket for the whole app,
// reconnecting on its own. After a reconnect everyone gets a "refresh", since events may
// have been missed while it was down.
import { useEffect, useRef } from 'react';
import { serverUrl, token } from './server.ts';

export interface SharedRoll {
  id: number;
  campaignId: number;
  userId: number | null;
  username: string | null;
  characterId: number | null;
  characterName: string | null;
  entry: unknown;
  createdAt: string;
}

export type LiveEvent =
  | { type: 'refresh' }
  | { type: 'character'; id: number; version: number; by: number }
  | { type: 'roll'; roll: SharedRoll }
  /** The campaign's initiative tracker changed. */
  | { type: 'initiative'; campaignId: number }
  /**
   * A notebook section shared with you changed (pageId: which page, if one). `shared: true` = the
   * section was just shared with you, with what to show in the pop-up.
   */
  | {
      type: 'notebook';
      sectionId: number;
      pageId?: number | null;
      campaignId: number | null;
      shared: boolean;
      title?: string;
      by?: string;
      pages?: number;
      imageId?: number | null;
    };

type Listener = (event: LiveEvent) => void;
const listeners = new Set<Listener>();

let socket: WebSocket | null = null;
let retry: ReturnType<typeof setTimeout> | undefined;
let delay = 1000;
let wanted = false;
let everConnected = false;

function wsUrl(): string {
  return `${serverUrl().replace(/^http/i, 'ws')}/api/live`;
}

function connect(): void {
  clearTimeout(retry);
  const t = token();
  if (!wanted || !t) return;
  const ws = new WebSocket(wsUrl());
  socket = ws;
  ws.onopen = () => ws.send(JSON.stringify({ token: t }));
  ws.onmessage = (msg) => {
    let event: { type?: string };
    try {
      event = JSON.parse(String(msg.data));
    } catch {
      return;
    }
    if (event.type === 'ready') {
      delay = 1000;
      if (everConnected) listeners.forEach((fn) => fn({ type: 'refresh' }));
      everConnected = true;
      return;
    }
    if (event.type === 'unauthorized') {
      wanted = false; // the next rpc call notices the expired login
      return;
    }
    listeners.forEach((fn) => fn(event as LiveEvent));
  };
  ws.onclose = () => {
    if (socket === ws) socket = null;
    if (!wanted) return;
    retry = setTimeout(connect, delay);
    delay = Math.min(30_000, delay * 2);
  };
}

/** Starts (or restarts, after a login) the live connection. */
export function startLive(): void {
  stopLive();
  wanted = true;
  everConnected = false;
  delay = 1000;
  connect();
}

export function stopLive(): void {
  wanted = false;
  clearTimeout(retry);
  socket?.close();
  socket = null;
}

/** Calls `handler` for every live event while the component is mounted. */
export function useLive(handler: Listener): void {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    const fn: Listener = (e) => latest.current(e);
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }, []);
}
