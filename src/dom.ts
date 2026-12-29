// The server component owns all controls. Check each tag before wiring its
// native API, so a missing/mismatched control fails at startup with its id.
const controls = {
  "memorial-marker": "dialog",
  "marker-close": "button",
  "marker-heading": "h2",
  "marker-figure": "figure",
  "marker-picture": "img",
  "marker-return": "button",
  place: "canvas",
  guide: "p",
  help: "button",
  status: "output",
  pointer: "div",
  loading: "div",
  "loading-ribbon": "img",
  sheet: "dialog",
  close: "button",
  swatch: "div",
  title: "h1",
  info: "div",
  written: "button",
  near: "button",
  new: "button",
  "marker-find": "button",
  "marker-back": "button",
  weather: "select",
  still: "input",
  write: "form",
  colors: "fieldset",
  choices: "div",
  colorName: "small",
  custom: "input",
  "entry-mode": "div",
  "mode-type": "button",
  "mode-hand": "button",
  typed: "div",
  text: "input",
  count: "small",
  "pen-pad": "div",
  neat: "input",
  "neat-note": "span",
  zoom: "button",
  "zoom-label": "span",
  paper: "canvas",
  "paper-hint": "span",
  pan: "div",
  left: "button",
  right: "button",
  undo: "button",
  redo: "button",
  "pen-count": "small",
  restart: "button",
  review: "button",
  read: "div",
  word: "blockquote",
  "ink-view": "div",
  "written-ink": "canvas",
  confirm: "div",
  warning: "p",
  back: "button",
  save: "button",
  beside: "button",
  error: "p",
  "privacy-check": "div",
  "privacy-ok": "input",
  challenge: "div",
  report: "button",
  "report-status": "button",
  safety: "div",
  "make-case": "div",
  "report-location": "p",
  reason: "select",
  "report-send": "button",
  "case-state": "p",
  lookup: "div",
  receipt: "input",
  "copy-case": "button",
  "case-check": "button",
  appeal: "button",
  "case-return": "button",
} as const satisfies Record<string, keyof HTMLElementTagNameMap>;

type ControlId = keyof typeof controls;
type Control<K extends ControlId> = HTMLElementTagNameMap[(typeof controls)[K]];

export const $ = <K extends ControlId>(id: K): Control<K> => {
  const element = document.getElementById(id);
  if (element?.localName !== controls[id])
    throw new Error("Missing " + controls[id] + "#" + id);
  return element as Control<K>;
};

// Each visit owns its controls. Aborting the visit removes all of its native
// handlers before the same server-rendered elements can be bound again.
export function listeners(signal?: AbortSignal) {
  return function on<K extends keyof HTMLElementEventMap>(
    element: HTMLElement,
    name: K,
    handler: (event: HTMLElementEventMap[K]) => void,
  ) {
    element.addEventListener(name, handler, { signal });
  };
}
