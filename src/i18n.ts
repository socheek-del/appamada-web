export type Language = "en" | "my";

export const LANGUAGE_OPTIONS: { code: Language; name: string }[] = [
  { code: "en", name: "English" },
  { code: "my", name: "မြန်မာ" },
];

const en = {
  appName: "Appamāda",
  books: "Books",
  settings: "Settings",
  settingsTitle: "Settings",
  close: "Close",
  loadingBooks: "Loading books…",
  emptyBooks: "No books are available yet.",
  loadError: "Books could not be loaded.",
  loadMoreError: "More books could not be loaded.",
  retry: "Try again",
  loadMore: "Load more",
  loadingMore: "Loading more…",
  view: "View",
  viewBook: "View {title}",
  download: "Download",
  downloadBook: "Download {title}",
  unknownAuthor: "Author unknown",
  savedOnDevice: "Saved on this device",
  offlineNotice: "You're offline. Books saved on this device are shown below.",
  noSavedBooks: "No books are saved on this device yet.",
  back: "Back",
  readingBook: "Reading {title}",
  pageOf: "Page {page} of {total}",
  previousPage: "Previous page",
  nextPage: "Next page",
  zoom: "Zoom",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  fitWidth: "Fit width",
  openingBook: "Opening book…",
  downloadingBook: "Downloading… {percent}%",
  saving: "Saving…",
  cancel: "Cancel",
  dismiss: "Dismiss",
  savedAs: "Saved as {name}.",
  downloadCancelled: "Download cancelled.",
  downloadFailed: "Download failed. {reason}",
  appearance: "Appearance",
  themeSystem: "System",
  themeLight: "Light",
  themeDark: "Dark",
  language: "Language",
  errorNotFound: "This book is no longer in the catalog.",
  errorWithdrawn: "This book was withdrawn from the source.",
  errorChanged: "This book changed at the source. Refresh the list and try again.",
  errorUnavailable: "The source is temporarily unavailable. Try again later.",
  errorOffline: "You're offline.",
  errorInvalidPdf: "The file is not a readable PDF.",
  errorInvalidAudio: "The file is not a readable audio file.",
  errorGeneric: "Something went wrong.",
  play: "Play",
  playBook: "Play {title}",
  audioKind: "Audio",
  listeningTo: "Listening to {title}",
  playbackFailed: "This audio could not be played.",
};

export type MessageKey = keyof typeof en;

const my: Record<MessageKey, string> = {
  appName: "အပ္ပမာဒ",
  books: "စာအုပ်များ",
  settings: "ဆက်တင်များ",
  settingsTitle: "ဆက်တင်များ",
  close: "ပိတ်ရန်",
  loadingBooks: "စာအုပ်များ ဖတ်နေသည်…",
  emptyBooks: "စာအုပ်များ မရှိသေးပါ။",
  loadError: "စာအုပ်များကို ဖတ်၍ မရပါ။",
  loadMoreError: "နောက်ထပ် စာအုပ်များကို ဖတ်၍ မရပါ။",
  retry: "ထပ်ကြိုးစားရန်",
  loadMore: "ထပ်မံကြည့်ရန်",
  loadingMore: "ထပ်မံ ဖတ်နေသည်…",
  view: "ဖတ်ရန်",
  viewBook: "{title} ကို ဖတ်ရန်",
  download: "ဒေါင်းလုဒ်",
  downloadBook: "{title} ကို ဒေါင်းလုဒ်ဆွဲရန်",
  unknownAuthor: "စာရေးသူ မသိရ",
  savedOnDevice: "ဤစက်တွင် သိမ်းထားသည့် စာအုပ်များ",
  offlineNotice: "အင်တာနက် မရှိပါ။ ဤစက်တွင် သိမ်းထားသည့် စာအုပ်များကို အောက်တွင် ပြထားသည်။",
  noSavedBooks: "ဤစက်တွင် သိမ်းထားသည့် စာအုပ် မရှိသေးပါ။",
  back: "နောက်သို့",
  readingBook: "{title} ကို ဖတ်နေသည်",
  pageOf: "စာမျက်နှာ {page} / {total}",
  previousPage: "ယခင် စာမျက်နှာ",
  nextPage: "နောက် စာမျက်နှာ",
  zoom: "ချဲ့ခြင်း",
  zoomIn: "ချဲ့ရန်",
  zoomOut: "ချုံ့ရန်",
  fitWidth: "အကျယ်အတိုင်း",
  openingBook: "စာအုပ်ကို ဖွင့်နေသည်…",
  downloadingBook: "ဒေါင်းလုဒ်ဆွဲနေသည်… {percent}%",
  saving: "သိမ်းနေသည်…",
  cancel: "ပယ်ဖျက်ရန်",
  dismiss: "ပိတ်ရန်",
  savedAs: "{name} အဖြစ် သိမ်းပြီးပါပြီ။",
  downloadCancelled: "ဒေါင်းလုဒ် ပယ်ဖျက်လိုက်ပါပြီ။",
  downloadFailed: "ဒေါင်းလုဒ် မအောင်မြင်ပါ။ {reason}",
  appearance: "အသွင်အပြင်",
  themeSystem: "စနစ်",
  themeLight: "အလင်း",
  themeDark: "အမှောင်",
  language: "ဘာသာစကား",
  errorNotFound: "ဤစာအုပ် ကက်တလော့တွင် မရှိတော့ပါ။",
  errorWithdrawn: "ဤစာအုပ်ကို မူရင်းရင်းမြစ်မှ ဖယ်ရှားလိုက်ပါပြီ။",
  errorChanged: "ဤစာအုပ်သည် မူရင်းရင်းမြစ်တွင် ပြောင်းလဲသွားပါသည်။ စာရင်းကို ပြန်တင်ပြီး ထပ်ကြိုးစားပါ။",
  errorUnavailable: "ရင်းမြစ် ယာယီ မရနိုင်ပါ။ နောက်မှ ထပ်ကြိုးစားပါ။",
  errorOffline: "အင်တာနက် မရှိပါ။",
  errorInvalidPdf: "ဖိုင်သည် ဖတ်နိုင်သော PDF မဟုတ်ပါ။",
  errorInvalidAudio: "ဖိုင်သည် ဖတ်နိုင်သော အသံဖိုင် မဟုတ်ပါ။",
  errorGeneric: "တစ်ခုခု မှားယွင်းနေပါသည်။",
  play: "ဖွင့်ရန်",
  playBook: "{title} ကို ဖွင့်ရန်",
  audioKind: "အသံ",
  listeningTo: "{title} ကို နားထောင်နေသည်",
  playbackFailed: "ဤအသံဖိုင်ကို ဖွင့်၍ မရပါ။",
};

export const MESSAGES: Record<Language, Record<MessageKey, string>> = { en, my };

export function interpolate(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => (name in vars ? String(vars[name]) : match));
}

export function deviceLanguage(languages: readonly string[]): Language {
  return languages.some((tag) => /^my(?![a-z])/i.test(tag)) ? "my" : "en";
}

export function scriptLang(text: string): "my" | undefined {
  return /[က-႟ꩠ-ꩿ]/.test(text) ? "my" : undefined;
}
