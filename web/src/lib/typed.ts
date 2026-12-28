/* What was typed on Payment QR and on Split a bill, for coming back to them from another page of the app (Privacy, the
   dashboard, the home page). It lives in this tab's memory only: a reload, closing the tab or signing out forgets it,
   and it is never stored or sent. Each page puts its form here when it closes and starts from it when it opens. */

export interface Typed {
  generate: { fmt: string; fmtChosen: boolean; vals: Record<string, Record<string, string>> } | null;
  split: {
    seq: number;
    people: { id: string; name: string }[];
    items: { id: string; name: string; price: string; shares: string[]; orphan?: boolean }[];
    tax: string;
    tip: string;
    currency: string;
    payerId: string;
    roundTo: string;
    method: string;
    mvals: Record<string, Record<string, string>>;
    restored: boolean;
    example: string;
    own: boolean | null;
  } | null;
}

export const typed: Typed = { generate: null, split: null };
