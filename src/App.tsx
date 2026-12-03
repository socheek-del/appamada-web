import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { loadCatalog } from "./lib/catalog";
import { deleteLocalFile, libraryStore } from "./lib/storage";
import type { Asset, Bookmark, CatalogRelease, Format, LibraryItem, Locale, Progress, SavedAsset, Teacher } from "./types";

type Route =
  | { page: "browse" }
  | { page: "search" }
  | { page: "library" }
  | { page: "item"; id: string }
  | { page: "teacher"; id: string }
  | { page: "collection"; id: string }
  | { page: "sources" };

type FilterState = { language: "all" | "en" | "my"; format: "all" | "book" | "talk" | "video" };
type DownloadState = { progress: number; error?: string };
type PlayerState = { assetId: string; itemId: string };

const STORE_LOCALE = "appamada:locale";
const STORE_THEME = "appamada:theme";

const copy = {
  en: {
    browse: "Browse", library: "Your library", saved: "Saved & recent", teachers: "Teachers", collections: "Collections", sources: "From the source",
    quiet: "A quiet place to study", hero: "Make room for the Dhamma.", heroSub: "Books and talks from teachers across Myanmar, gathered in one calm place to read and listen.",
    explore: "Explore the library", continue: "Continue listening", browseByTeacher: "Learn from a teacher", libraryTitle: "A small beginning, carefully gathered.",
    librarySub: "A first selection from Dhamma Download. Your notes, saved talks and reading progress stay on this device.",
    search: "Search teachers, talks and books", searchTitle: "Find something to study", searchHint: "Try a teacher, a title, or a topic.",
    all: "All", books: "Books", talks: "Talks", videos: "Videos", english: "English", myanmar: "Myanmar", allLanguages: "Any language", allFormats: "Any format",
    results: "results", noMatches: "Nothing matched that search.", clear: "Clear filters", source: "Source: Dhamma Download", openSource: "Open original source", save: "Save to device", savedOnDevice: "Saved on this device", remove: "Remove download",
    bookmark: "Bookmark this spot", bookmarked: "Spot bookmarked", bookmarks: "Bookmarks", downloads: "Downloads", inProgress: "In progress", emptyLibrary: "Your library starts here.", emptyLibrarySub: "Save a book or talk and it will be ready here for your next visit.",
    noSaved: "Nothing saved yet.", recent: "Recently opened", back: "Back to library", listen: "Listen to this talk", read: "Read this book", openItem: "Open", by: "by", study: "Study", guest: "No account needed", offline: "Offline ready", online: "Online", reading: "Reading position", page: "Page", resume: "Resume where you left off", jump: "Go", loading: "Opening the library…", loadingFailed: "The library could not open. Try refreshing when you are online.",
    storageError: "This browser cannot save files for offline use.", sourceUnavailable: "The original host did not allow an offline copy. You can still open its source page.", savedCount: "items in this first selection", format: "Format", language: "Content language", topic: "Topics", aboutSource: "Dhamma Download has shared Burmese and English Dhamma resources since 2002.", openNew: "Opens the original site in a new tab.", searchSubmit: "Search", skip: "Skip to content", menu: "Open navigation", theme: "Switch theme", locale: "Change interface language", footer: "A study companion for the teachings, with credit to the people and places that preserve them.", version: "Catalog v1 · sample selection",
    playerIdle: "Choose an MP3 to listen", playError: "This recording could not play here.", continueAt: "Continue from", storage: "Stored only in this browser profile.", noBookmarks: "No bookmarks yet.", noDownloads: "No downloaded books or talks yet.",
  },
  my: {
    browse: "လေ့လာရန်", library: "ကိုယ်ပိုင်စာကြည့်တိုက်", saved: "သိမ်းထားသည်", teachers: "ဆရာတော်များ", collections: "တရားစုများ", sources: "မူရင်းအရင်းအမြစ်",
    quiet: "ငြိမ်းချမ်းသော ဓမ္မလေ့လာရာ", hero: "ဓမ္မအတွက် အချိန်ပေးပါ။", heroSub: "မြန်မာနိုင်ငံမှ ဆရာတော်များ၏ စာအုပ်နှင့် တရားတော်များကို တစ်နေရာတည်းတွင် လေ့လာနာယူနိုင်ပါသည်။",
    explore: "ဓမ္မစာကြည့်တိုက်ကို ကြည့်ရန်", continue: "ဆက်လက်နာယူရန်", browseByTeacher: "ဆရာတော်အလိုက် လေ့လာရန်", libraryTitle: "သေချာစုဆောင်းထားသော အစပြုမှု။",
    librarySub: "Dhamma Download မှ ရွေးချယ်ထားသော အစိတ်အပိုင်းဖြစ်ပါသည်။ မှတ်စုများနှင့် လေ့လာမှုအခြေအနေများကို ဤစက်တွင်သာ သိမ်းဆည်းပါသည်။",
    search: "ဆရာတော်၊ တရား၊ စာအုပ် ရှာရန်", searchTitle: "လေ့လာရန် အကြောင်းအရာရှာပါ", searchHint: "ဆရာတော်၊ ခေါင်းစဉ် သို့မဟုတ် အကြောင်းအရာဖြင့် ရှာပါ။",
    all: "အားလုံး", books: "စာအုပ်", talks: "တရားတော်", videos: "ဗီဒီယို", english: "အင်္ဂလိပ်", myanmar: "မြန်မာ", allLanguages: "ဘာသာစကားအားလုံး", allFormats: "အမျိုးအစားအားလုံး",
    results: "ခု တွေ့ရှိသည်", noMatches: "ကိုက်ညီသော အကြောင်းအရာ မတွေ့ပါ။", clear: "စစ်ထုတ်မှု ဖျက်ရန်", source: "မူရင်း: Dhamma Download", openSource: "မူရင်းစာမျက်နှာ ဖွင့်ရန်", save: "စက်ထဲသိမ်းရန်", savedOnDevice: "ဤစက်ထဲသိမ်းပြီး", remove: "ဒေါင်းလုဒ် ဖယ်ရှားရန်",
    bookmark: "ဤနေရာကို မှတ်သားရန်", bookmarked: "မှတ်သားပြီးပါပြီ", bookmarks: "မှတ်သားချက်များ", downloads: "ဒေါင်းလုဒ်များ", inProgress: "ဆက်လက်လေ့လာရန်", emptyLibrary: "သင့်စာကြည့်တိုက် စတင်ပါ။", emptyLibrarySub: "စာအုပ် သို့မဟုတ် တရားတော်တစ်ခုကို သိမ်းလိုက်ပါက နောက်တစ်ခါပြန်လာချိန်တွင် ဤနေရာ၌ တွေ့ရပါမည်။",
    noSaved: "သိမ်းထားသော အကြောင်းအရာ မရှိသေးပါ။", recent: "မကြာသေးမီက ဖွင့်ထားသည်", back: "စာကြည့်တိုက်သို့ ပြန်ရန်", listen: "ဤတရားတော်ကို နာယူရန်", read: "ဤစာအုပ်ကို ဖတ်ရန်", openItem: "ဖွင့်ရန်", by: "ဟောကြားသူ", study: "လေ့လာရန်", guest: "အကောင့်မလိုပါ", offline: "အော့ဖ်လိုင်းရနိုင်သည်", online: "အွန်လိုင်း", reading: "ဖတ်ရှုနေရာ", page: "စာမျက်နှာ", resume: "နောက်ဆုံးနေရာမှ ဆက်လက်ဖတ်ရန်", jump: "သွားရန်", loading: "စာကြည့်တိုက်ကို ဖွင့်နေသည်…", loadingFailed: "စာကြည့်တိုက်ကို ဖွင့်မရပါ။ အွန်လိုင်းချိတ်ဆက်ပြီး ပြန်စမ်းပါ။",
    storageError: "ဤဘရောက်ဇာတွင် အော့ဖ်လိုင်းဖတ်ရန် ဖိုင်များ သိမ်းဆည်းမရပါ။", sourceUnavailable: "မူရင်းအိမ်ရှင်မှ သိမ်းဆည်းခွင့်မပြုပါ။ မူရင်းစာမျက်နှာကို ဖွင့်နိုင်ပါသည်။", savedCount: "ခုကို ရွေးချယ်ထားသည်", format: "အမျိုးအစား", language: "အကြောင်းအရာဘာသာစကား", topic: "အကြောင်းအရာများ", aboutSource: "Dhamma Download သည် မြန်မာနှင့် အင်္ဂလိပ် ဓမ္မအရင်းအမြစ်များကို ၂၀၀၂ ခုနှစ်မှစ၍ မျှဝေလာပါသည်။", openNew: "မူရင်းဝက်ဘ်ဆိုက်ကို tab အသစ်တွင် ဖွင့်မည်။", searchSubmit: "ရှာရန်", skip: "အကြောင်းအရာသို့ ကျော်ရန်", menu: "လမ်းညွှန်ဖွင့်ရန်", theme: "အရောင်ပုံစံပြောင်းရန်", locale: "မျက်နှာပြင်ဘာသာစကားပြောင်းရန်", footer: "သင်ကြားချက်များကို လေ့လာရန်အဖော်၊ ဓမ္မအရင်းအမြစ်များကို ထိန်းသိမ်းသူများအား အသိအမှတ်ပြုလျက်။", version: "Catalog v1 · နမူနာရွေးချယ်မှု",
    playerIdle: "နာယူရန် MP3 တစ်ခု ရွေးပါ", playError: "ဤအသံဖိုင်ကို ဤနေရာတွင် ဖွင့်၍မရပါ။", continueAt: "ဆက်လက်ရန်", storage: "ဤဘရောက်ဇာ profile တွင်သာ သိမ်းထားပါသည်။", noBookmarks: "မှတ်သားထားသည် မရှိသေးပါ။", noDownloads: "ဒေါင်းလုဒ် စာအုပ် သို့မဟုတ် တရားတော် မရှိသေးပါ။",
  },
} satisfies Record<Locale, Record<string, string>>;

function initialLocale(): Locale {
  const saved = localStorage.getItem(STORE_LOCALE);
  if (saved === "en" || saved === "my") return saved;
  return navigator.language.toLowerCase().startsWith("my") ? "my" : "en";
}

function parseRoute(): Route {
  const parts = window.location.pathname.split("/").filter(Boolean);
  if (parts[0] === "item" && parts[1]) return { page: "item", id: decodeURIComponent(parts[1]) };
  if (parts[0] === "teacher" && parts[1]) return { page: "teacher", id: decodeURIComponent(parts[1]) };
  if (parts[0] === "collection" && parts[1]) return { page: "collection", id: decodeURIComponent(parts[1]) };
  if (parts[0] === "search") return { page: "search" };
  if (parts[0] === "library") return { page: "library" };
  if (parts[0] === "sources") return { page: "sources" };
  return { page: "browse" };
}

function normalize(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase().replace(/[\u200b\u200c\u200d\ufeff]/g, "").trim();
}

function formatTitle(format: Format, locale: Locale): string {
  if (locale === "my") return format === "book" ? "စာအုပ်" : format === "talk" ? "တရားတော်" : format === "video" ? "ဗီဒီယို" : format === "course" ? "သင်တန်း" : "လင့်ခ်";
  return format === "book" ? "Book" : format === "talk" ? "Talk" : format === "video" ? "Video" : format === "course" ? "Course" : "Link";
}

function sourceUrl(item: LibraryItem, catalog: CatalogRelease): string {
  return catalog.assets.find((asset) => item.assetIds.includes(asset.id))?.sourcePage ?? item.sourcePage;
}

function localRoute(path: string): boolean {
  return path.startsWith("/") && !path.startsWith("//");
}

export default function App() {
  const [catalog, setCatalog] = useState<CatalogRelease | null>(null);
  const [loadSource, setLoadSource] = useState<"current" | "cached" | "fixture">("fixture");
  const [route, setRoute] = useState<Route>(() => parseRoute());
  const [locale, setLocale] = useState<Locale>(initialLocale);
  const [theme, setTheme] = useState(() => localStorage.getItem(STORE_THEME) ?? "light");
  const [online, setOnline] = useState(navigator.onLine);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [progress, setProgress] = useState<Progress[]>([]);
  const [savedAssets, setSavedAssets] = useState<SavedAsset[]>([]);
  const [activePlayer, setActivePlayer] = useState<PlayerState | null>(null);
  const [downloadState, setDownloadState] = useState<Record<string, DownloadState>>({});
  const [playerError, setPlayerError] = useState(false);
  const audioRef = useRef<HTMLAudioElement>(null);
  const t = copy[locale];

  useEffect(() => {
    let alive = true;
    loadCatalog().then((result) => {
      if (!alive) return;
      setCatalog(result.catalog);
      setLoadSource(result.source);
    });
    libraryStore.getBookmarks().then((rows) => alive && setBookmarks(rows)).catch(() => undefined);
    libraryStore.getProgress().then((rows) => alive && setProgress(rows)).catch(() => undefined);
    libraryStore.getSavedAssets().then((rows) => alive && setSavedAssets(rows)).catch(() => undefined);
    const onPop = (event: PopStateEvent) => {
      setRoute(parseRoute());
      requestAnimationFrame(() => window.scrollTo(0, Number(event.state?.scrollY ?? 0)));
    };
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener("popstate", onPop);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      alive = false;
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dataset.locale = locale;
    document.documentElement.dataset.theme = theme;
    localStorage.setItem(STORE_LOCALE, locale);
    localStorage.setItem(STORE_THEME, theme);
  }, [locale, theme]);

  const navigate = useCallback((path: string) => {
    if (!localRoute(path)) {
      window.open(path, "_blank", "noopener,noreferrer");
      return;
    }
    history.replaceState({ ...history.state, scrollY: window.scrollY }, "", window.location.href);
    history.pushState({ scrollY: 0 }, "", path);
    setRoute(parseRoute());
    window.scrollTo(0, 0);
  }, []);

  const updateSearchFilters = useCallback((filters: FilterState) => {
    const params = new URLSearchParams(window.location.search);
    if (filters.language === "all") params.delete("language"); else params.set("language", filters.language);
    if (filters.format === "all") params.delete("format"); else params.set("format", filters.format);
    const path = `${window.location.pathname}${params.size ? `?${params}` : ""}`;
    history.replaceState({ ...history.state, scrollY: window.scrollY }, "", path);
  }, []);

  const itemById = useMemo(() => new Map((catalog?.items ?? []).map((item) => [item.id, item])), [catalog]);
  const assetById = useMemo(() => new Map((catalog?.assets ?? []).map((asset) => [asset.id, asset])), [catalog]);
  const teacherById = useMemo(() => new Map((catalog?.teachers ?? []).map((teacher) => [teacher.id, teacher])), [catalog]);
  const playerItem = activePlayer ? itemById.get(activePlayer.itemId) : undefined;
  const playerAsset = activePlayer ? assetById.get(activePlayer.assetId) : undefined;
  const playerSaved = playerAsset ? savedAssets.find((asset) => asset.assetId === playerAsset.id && asset.revision === playerAsset.revision) : undefined;
  const playerUrl = playerSaved ? `/_local/${encodeURIComponent(playerSaved.fileName)}` : playerAsset?.activeUrl;

  async function toggleBookmark(item: LibraryItem, location: number, assetId?: string) {
    const existing = bookmarks.find((bookmark) => bookmark.itemId === item.id && bookmark.location === location && bookmark.assetId === assetId);
    if (existing) {
      await libraryStore.removeBookmark(existing.id).catch(() => undefined);
      setBookmarks((current) => current.filter((bookmark) => bookmark.id !== existing.id));
      return;
    }
    const row: Bookmark = { id: `${item.id}-${assetId ?? "item"}-${location}-${Date.now()}`, itemId: item.id, assetId, location, label: item.format === "book" ? `${t.page} ${location}` : undefined, updatedAt: Date.now() };
    await libraryStore.setBookmark(row).catch(() => undefined);
    setBookmarks((current) => [...current, row]);
  }

  async function saveProgress(itemId: string, location: number, assetId?: string) {
    if (!Number.isFinite(location) || location < 0) return;
    const row: Progress = { itemId, assetId, location, updatedAt: Date.now() };
    await libraryStore.setProgress(row).catch(() => undefined);
    setProgress((current) => [...current.filter((entry) => entry.itemId !== itemId), row]);
  }

  async function downloadAsset(asset: Asset, item: LibraryItem) {
    if (!navigator.storage || !("getDirectory" in navigator.storage)) {
      setDownloadState((state) => ({ ...state, [asset.id]: { progress: 0, error: t.storageError } }));
      return;
    }
    const controller = new AbortController();
    setDownloadState((state) => ({ ...state, [asset.id]: { progress: 0 } }));
    try {
      await navigator.storage.persist?.();
      const estimate = await navigator.storage.estimate();
      const response = await fetch(asset.activeUrl, { signal: controller.signal, mode: "cors" });
      if (!response.ok || response.type === "opaque" || !response.body) throw new Error(t.sourceUnavailable);
      const headerSize = Number(response.headers.get("Content-Length") || 0);
      const expected = asset.sizeBytes || headerSize;
      if (estimate.quota && expected && estimate.quota - (estimate.usage ?? 0) < expected * 1.1) throw new Error("There may not be enough free space for this file.");
      const extension = asset.kind === "pdf" ? "pdf" : asset.kind === "video" ? "mp4" : asset.mediaType === "audio/mpeg" ? "mp3" : "bin";
      const fileName = `${asset.id}-${asset.revision}.${extension}`.replace(/[^a-zA-Z0-9._-]/g, "-");
      const storage = navigator.storage as StorageManager & { getDirectory: () => Promise<FileSystemDirectoryHandle> };
      const root = await storage.getDirectory();
      const fileHandle = await root.getFileHandle(fileName, { create: true });
      const writable = await fileHandle.createWritable();
      const reader = response.body.getReader();
      let received = 0;
      try {
        while (true) {
          const result = await reader.read();
          if (result.done) break;
          await writable.write(result.value);
          received += result.value.byteLength;
          setDownloadState((state) => ({ ...state, [asset.id]: { progress: expected ? Math.min(received / expected, 0.99) : 0 } }));
        }
        await writable.close();
      } catch (error) {
        await writable.abort().catch(() => undefined);
        await deleteLocalFile(fileName);
        throw error;
      }
      const saved: SavedAsset = { assetId: asset.id, itemId: item.id, revision: asset.revision, fileName, sizeBytes: received, savedAt: Date.now(), title: item.title, kind: asset.kind };
      await libraryStore.setSavedAsset(saved);
      setSavedAssets((current) => [...current.filter((entry) => entry.assetId !== asset.id), saved]);
      setDownloadState((state) => ({ ...state, [asset.id]: { progress: 1 } }));
    } catch (error) {
      const message = error instanceof Error ? error.message : t.sourceUnavailable;
      setDownloadState((state) => ({ ...state, [asset.id]: { progress: 0, error: message } }));
    }
  }

  async function removeDownload(saved: SavedAsset) {
    await deleteLocalFile(saved.fileName);
    await libraryStore.removeSavedAsset(saved.assetId).catch(() => undefined);
    setSavedAssets((current) => current.filter((entry) => entry.assetId !== saved.assetId));
    setDownloadState((current) => { const next = { ...current }; delete next[saved.assetId]; return next; });
  }

  if (!catalog) return <div className="loading-state"><div className="lotus-mark" aria-hidden="true" /><p>{t.loading}</p></div>;
  if (catalog.items.length === 0) return <div className="loading-state"><div className="lotus-mark" aria-hidden="true" /><p>{t.loadingFailed}</p></div>;

  const nav = [
    { id: "browse", label: t.browse, route: "/", icon: "grid" },
    { id: "search", label: t.searchTitle, route: "/search", icon: "search" },
    { id: "library", label: t.saved, route: "/library", icon: "bookmark" },
  ];
  const activeNav = route.page === "item" || route.page === "teacher" || route.page === "collection" ? "browse" : route.page;

  const openItem = (id: string) => navigate(`/item/${encodeURIComponent(id)}`);
  const openTeacher = (id: string) => navigate(`/teacher/${encodeURIComponent(id)}`);
  const toggleLocale = () => setLocale((current) => current === "en" ? "my" : "en");
  const toggleTheme = () => setTheme((current) => current === "dark" ? "light" : "dark");

  return (
    <div className="app-frame">
      <a className="skip-link" href="#main-content">{t.skip}</a>
      <aside className="sidebar" aria-label="Main navigation">
        <button className="brand-lockup" onClick={() => navigate("/")} aria-label="Appamāda home">
          <span className="lotus-mark" aria-hidden="true"><i /><i /><i /></span>
          <span className="brand-name">Appamāda</span>
        </button>
        <div className="sidebar-label">{locale === "en" ? "THE LIBRARY" : "စာကြည့်တိုက်"}</div>
        <nav className="side-nav">
          {nav.map((item) => <NavButton key={item.id} active={activeNav === item.id} icon={item.icon} label={item.label} onClick={() => navigate(item.route)} />)}
        </nav>
        <div className="sidebar-label teacher-label">{t.teachers}</div>
        <nav className="teacher-nav" aria-label={t.teachers}>
          {catalog.teachers.slice(0, 4).map((teacher) => (
            <button className="teacher-link" key={teacher.id} onClick={() => openTeacher(teacher.id)}><span className="teacher-initial">{teacher.name.slice(0, 1)}</span><span>{teacher.name}</span></button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="availability"><span className={online ? "status-dot" : "status-dot offline"} />{online ? t.online : t.offline}</div>
          <div className="device-note">{t.guest}<br /><span>{t.storage}</span></div>
          <a className="source-credit" href="https://www.dhammadownload.com/" target="_blank" rel="noreferrer">{t.source}<span aria-hidden="true"> ↗</span></a>
        </div>
      </aside>

      <div className="app-main">
        <header className="topbar">
          <div className="breadcrumb"><span>{route.page === "browse" ? t.browse : route.page === "search" ? t.searchTitle : route.page === "library" ? t.library : route.page === "sources" ? t.sources : t.browse}</span>{route.page === "item" && <span className="breadcrumb-current"> / {itemById.get(route.id)?.title ?? ""}</span>}</div>
          <form className="top-search" onSubmit={(event) => { event.preventDefault(); const data = new FormData(event.currentTarget); const value = String(data.get("q") ?? ""); navigate(value ? `/search?q=${encodeURIComponent(value)}` : "/search"); }} role="search">
            <Icon name="search" /><input aria-label={t.search} name="q" placeholder={t.search} defaultValue={route.page === "search" ? new URLSearchParams(location.search).get("q") ?? "" : ""} /><kbd>⌘ K</kbd>
          </form>
          <div className="top-actions">
            <button className="icon-button theme-toggle" onClick={toggleTheme} aria-label={t.theme} title={t.theme}><Icon name={theme === "dark" ? "sun" : "moon"} /></button>
            <button className="locale-toggle" onClick={toggleLocale} aria-label={t.locale}>{locale === "en" ? "မြန်မာ" : "EN"}</button>
          </div>
        </header>

        <main id="main-content" className="page-content" tabIndex={-1}>
          {route.page === "browse" && <BrowsePage catalog={catalog} locale={locale} t={t} onNavigate={navigate} onOpenItem={openItem} onOpenTeacher={openTeacher} savedAssets={savedAssets} progress={progress} />}
          {route.page === "search" && <SearchPage catalog={catalog} locale={locale} t={t} query={new URLSearchParams(location.search).get("q") ?? ""} onOpenItem={openItem} onOpenTeacher={openTeacher} filtersChanged={updateSearchFilters} />}
          {route.page === "library" && <LibraryPage catalog={catalog} t={t} bookmarks={bookmarks} progress={progress} savedAssets={savedAssets} onOpenItem={openItem} onRemoveBookmark={async (bookmark) => { await libraryStore.removeBookmark(bookmark.id).catch(() => undefined); setBookmarks((rows) => rows.filter(({ id }) => id !== bookmark.id)); }} onRemoveDownload={removeDownload} />}
          {route.page === "item" && <ItemPage key={route.id} item={itemById.get(route.id)} catalog={catalog} locale={locale} t={t} teachers={teacherById} bookmarks={bookmarks} progress={progress} savedAssets={savedAssets} downloadState={downloadState} onNavigate={navigate} onBookmark={toggleBookmark} onSaveProgress={saveProgress} onDownload={downloadAsset} onRemoveDownload={removeDownload} onPlay={(assetId, itemId) => { setActivePlayer({ assetId, itemId }); setPlayerError(false); }} />}
          {route.page === "teacher" && <TeacherPage teacher={teacherById.get(route.id)} catalog={catalog} locale={locale} t={t} onOpenItem={openItem} />}
          {route.page === "collection" && <CollectionPage collection={catalog.collections.find((collection) => collection.id === route.id)} catalog={catalog} locale={locale} t={t} onOpenItem={openItem} />}
          {route.page === "sources" && <SourcesPage catalog={catalog} locale={locale} t={t} />}
          <footer className="page-footer"><span>{t.footer}</span><span>{t.version}</span></footer>
        </main>
      </div>

      <nav className="mobile-nav" aria-label="Main navigation">
        {nav.map((item) => <NavButton key={item.id} active={activeNav === item.id} icon={item.icon} label={item.id === "search" ? (locale === "en" ? "Search" : "ရှာရန်") : item.label} onClick={() => navigate(item.route)} />)}
      </nav>

      <PlayerDock item={playerItem} asset={playerAsset} url={playerUrl} catalog={catalog} locale={locale} t={t} progress={progress} audioRef={audioRef} error={playerError} onError={() => setPlayerError(true)} onProgress={saveProgress} />
      <div className="catalog-status" aria-live="polite">{loadSource === "fixture" ? (locale === "en" ? "Using the bundled sample catalog" : "နမူနာ catalog ကို အသုံးပြုနေသည်") : ""}</div>
    </div>
  );
}

function Icon({ name }: { name: string }) {
  const common = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true as const };
  const paths: Record<string, React.ReactNode> = {
    grid: <><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></>,
    search: <><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.2 4.2" /></>,
    bookmark: <><path d="M6.5 4.5A1.5 1.5 0 0 1 8 3h8a1.5 1.5 0 0 1 1.5 1.5V21l-5.5-3.5L6.5 21V4.5Z" /></>,
    book: <><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21V5.5Z" /><path d="M4 5.5V21M8 7h8M8 11h7" /></>,
    play: <path d="m8 5 11 7-11 7V5Z" fill="currentColor" stroke="none" />,
    pause: <><path d="M8 5v14M16 5v14" strokeWidth="2.5" /></>,
    arrow: <><path d="M5 12h14M13 6l6 6-6 6" /></>,
    external: <><path d="M14 4h6v6M20 4l-9 9" /><path d="M18 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6" /></>,
    sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" /></>,
    moon: <path d="M20.2 15.7A8 8 0 0 1 8.3 3.8a8.2 8.2 0 1 0 11.9 11.9Z" />,
    download: <><path d="M12 3v12m-5-5 5 5 5-5" /><path d="M5 17v3h14v-3" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    menu: <><path d="M4 7h16M4 12h16M4 17h16" /></>,
  };
  return <svg {...common}>{paths[name] ?? paths.grid}</svg>;
}

function NavButton({ active, icon, label, onClick }: { active: boolean; icon: string; label: string; onClick: () => void }) {
  return <button className={`nav-button ${active ? "active" : ""}`} aria-current={active ? "page" : undefined} onClick={onClick}><Icon name={icon} /><span>{label}</span></button>;
}

function BrowsePage({ catalog, locale, t, onNavigate, onOpenItem, onOpenTeacher, savedAssets, progress }: { catalog: CatalogRelease; locale: Locale; t: Record<string, string>; onNavigate: (path: string) => void; onOpenItem: (id: string) => void; onOpenTeacher: (id: string) => void; savedAssets: SavedAsset[]; progress: Progress[] }) {
  const featured = catalog.items.find((item) => item.featured) ?? catalog.items[0];
  const lastProgress = [...progress].sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const lastItem = lastProgress ? catalog.items.find((item) => item.id === lastProgress.itemId) : undefined;
  const lastTeacher = lastItem?.teacherIds.map((id) => catalog.teachers.find((teacher) => teacher.id === id)?.name).filter(Boolean).join(", ");
  const formatCount = (format: Format) => catalog.items.filter((item) => item.format === format).length;

  return <>
    <section className="welcome-hero">
      <div className="hero-copy">
        <div className="eyebrow"><span className="eyebrow-dot" />{t.quiet}</div>
        <h1>{t.hero}</h1>
        <p className="hero-description">{t.heroSub}</p>
        <div className="hero-actions">
          <button className="button button-dark" onClick={() => onNavigate("/search")}><span>{t.explore}</span><Icon name="arrow" /></button>
          <span className="micro-note"><Icon name="bookmark" /> {t.guest}</span>
        </div>
      </div>
      <button className="feature-art" onClick={() => onOpenItem(featured.id)} aria-label={`${t.read}: ${featured.title}`}>
        <div className="feature-topline"><span>APPAMĀDA · READING ROOM</span><span>01 / 04</span></div>
        <div className="feature-illustration" aria-hidden="true"><span className="sun-disc" /><span className="river-line line-one" /><span className="river-line line-two" /><span className="mountain-shape" /></div>
        <div className="feature-caption"><span className="feature-label">{locale === "en" ? "FEATURED READING" : "ရွေးချယ်ဖတ်ရှုရန်"}</span><span className="feature-title">{featured.title}</span><span className="feature-author">{t.by} {catalog.teachers.find((teacher) => featured.teacherIds.includes(teacher.id))?.name}</span></div>
        <span className="feature-open"><Icon name="arrow" /></span>
      </button>
      <div className="hero-vertical-note" aria-hidden="true">A SLOWER WAY TO LEARN · 001</div>
    </section>

    {lastItem && <section className="continue-strip">
      <div className="continue-icon"><Icon name="play" /></div>
      <div className="continue-copy"><span className="section-kicker">{t.continue}</span><strong>{lastItem.title}</strong><span>{lastTeacher} · {lastItem.format === "book" ? `${t.page} ${lastProgress.location}` : `${Math.floor(lastProgress.location / 60)}:${String(Math.floor(lastProgress.location % 60)).padStart(2, "0")}`}</span></div>
      <button className="text-arrow" onClick={() => onOpenItem(lastItem.id)}>{t.resume}<Icon name="arrow" /></button>
    </section>}

    <section className="library-intro-row">
      <div><div className="section-kicker">{locale === "en" ? "THE COLLECTION" : "ဓမ္မစာစု"}</div><h2>{t.libraryTitle}</h2><p>{t.librarySub}</p></div>
      <div className="collection-stats" aria-label={`${catalog.items.length} ${t.savedCount}`}>
        <strong>{String(catalog.items.length).padStart(2, "0")}</strong><span>{locale === "en" ? "SELECTED ITEMS" : "ရွေးချယ်ထားသည်"}</span>
      </div>
    </section>

    <div className="format-pills" aria-label={t.format}>
      <button onClick={() => onNavigate("/search")}>{t.all}<b>{String(catalog.items.length).padStart(2, "0")}</b></button>
      <button onClick={() => onNavigate("/search?format=book")}>{t.books}<b>{String(formatCount("book")).padStart(2, "0")}</b></button>
      <button onClick={() => onNavigate("/search?format=talk")}>{t.talks}<b>{String(formatCount("talk")).padStart(2, "0")}</b></button>
      <button onClick={() => onNavigate("/sources")}>{t.sources}<Icon name="arrow" /></button>
    </div>

    <section className="catalog-grid" aria-label={t.browse}>
      {catalog.items.slice(0, 4).map((item, index) => <CatalogCard key={item.id} item={item} catalog={catalog} locale={locale} index={index + 1} onOpen={() => onOpenItem(item.id)} onTeacher={() => onOpenTeacher(item.teacherIds[0])} saved={item.assetIds.some((id) => savedAssets.some((asset) => asset.assetId === id))} />)}
    </section>

    <section className="teacher-section">
      <div className="section-heading"><div><div className="section-kicker">{locale === "en" ? "VOICES TO LEARN FROM" : "လေ့လာရန် ဆရာတော်များ"}</div><h2>{t.browseByTeacher}</h2></div><button className="text-arrow" onClick={() => onNavigate("/sources")}>{locale === "en" ? "All source indexes" : "အညွှန်းအားလုံး"}<Icon name="arrow" /></button></div>
      <div className="teacher-grid">{catalog.teachers.map((teacher, index) => <TeacherCard key={teacher.id} teacher={teacher} count={teacher.itemIds.length} index={index + 1} onClick={() => onOpenTeacher(teacher.id)} />)}</div>
    </section>

    <section className="source-note">
      <div className="source-seal" aria-hidden="true"><span>ဓ</span></div>
      <div className="source-note-copy"><div className="section-kicker">{t.sources}</div><h3>{locale === "en" ? "Shared with gratitude." : "ကျေးဇူးတင်စွာ မျှဝေပါသည်။"}</h3><p>{t.aboutSource}</p></div>
      <a className="source-note-link" href="https://www.dhammadownload.com/" target="_blank" rel="noreferrer" aria-label={t.openNew}><Icon name="external" /></a>
    </section>
  </>;
}

function CatalogCard({ item, catalog, locale, index, onOpen, onTeacher, saved }: { item: LibraryItem; catalog: CatalogRelease; locale: Locale; index: number; onOpen: () => void; onTeacher: () => void; saved: boolean }) {
  const teacher = catalog.teachers.find((entry) => item.teacherIds.includes(entry.id));
  const kind = item.format === "book" ? (locale === "en" ? "BOOK" : "စာအုပ်") : item.language === "my" ? "BURMESE TALK" : "DHAMMA TALK";
  return <article className={`catalog-card cover-${item.cover}`}>
    <button className="cover-button" onClick={onOpen} aria-label={`${locale === "en" ? "Open" : "ဖွင့်ရန်"}: ${item.title}`}>
      <Cover item={item} index={index} />
      <span className="cover-number">{String(index).padStart(2, "0")}</span>
      {saved && <span className="saved-ribbon"><Icon name="check" /></span>}
      <span className="cover-open"><Icon name="arrow" /></span>
    </button>
    <div className="card-body">
      <div className="card-meta"><span>{kind}</span><span>{item.language === "en" ? "EN" : item.language === "my" ? "MY" : "PĀLI"}</span></div>
      <button className="card-title" onClick={onOpen}>{item.title}</button>
      <button className="card-teacher" onClick={onTeacher}>{teacher?.name ?? "Dhamma Download"}</button>
      {item.subtitle && <p className="card-subtitle">{item.subtitle}</p>}
    </div>
  </article>;
}

function Cover({ item, index }: { item: LibraryItem; index: number }) {
  const lines: Record<string, [string, string]> = {
    leaf: ["VIVEKA", "wisdom in practice"], linework: ["CETASIKA", "a study in mind"], night: ["ABHIDHAMMA", "in daily life"], sand: ["SATIPAṬṬHĀNA", "a teaching archive"],
  };
  const [top, bottom] = lines[item.cover];
  return <span className={`cover-art art-${item.cover}`}>
    <span className="cover-orbit orbit-a" /><span className="cover-orbit orbit-b" />
    <span className="cover-lotus" aria-hidden="true"><i /><i /><i /><i /><i /></span>
    <span className="cover-wordmark">APPAMĀDA <b>— {top}</b></span>
    <span className="cover-main-title">{item.title}</span>
    <span className="cover-art-bottom">{bottom}<small> · {String(index).padStart(2, "0")}</small></span>
    <span className="cover-stripe" />
  </span>;
}

function TeacherCard({ teacher, count, index, onClick }: { teacher: Teacher; count: number; index: number; onClick: () => void }) {
  return <button className="teacher-card" onClick={onClick}><span className={`teacher-portrait portrait-${(index % 4) + 1}`}><span>{teacher.name.slice(0, 1)}</span></span><span className="teacher-card-copy"><strong>{teacher.name}</strong><small>{String(count).padStart(2, "0")} {count === 1 ? "selection" : "selections"}</small></span><Icon name="arrow" /></button>;
}

function SearchPage({ catalog, locale, t, query, onOpenItem, onOpenTeacher, filtersChanged }: { catalog: CatalogRelease; locale: Locale; t: Record<string, string>; query: string; onOpenItem: (id: string) => void; onOpenTeacher: (id: string) => void; filtersChanged: (filters: FilterState) => void }) {
  const params = new URLSearchParams(location.search);
  const [language, setLanguage] = useState<FilterState["language"]>((params.get("language") as FilterState["language"]) || "all");
  const [format, setFormat] = useState<FilterState["format"]>((params.get("format") as FilterState["format"]) || "all");
  const needle = normalize(query);
  const items = catalog.items.filter((item) => {
    if (language !== "all" && item.language !== language) return false;
    if (format !== "all" && item.format !== format) return false;
    if (!needle) return true;
    const teacherNames = item.teacherIds.flatMap((id) => {
      const teacher = catalog.teachers.find((row) => row.id === id);
      return teacher ? [teacher.name, ...teacher.alternateNames] : [];
    });
    const collection = item.collectionId ? catalog.collections.find((row) => row.id === item.collectionId)?.title ?? "" : "";
    return normalize([item.title, item.originalTitle, item.subtitle, ...item.topics, collection, ...teacherNames].filter(Boolean).join(" ")).includes(needle);
  });
  function setFilter(next: FilterState) {
    setLanguage(next.language); setFormat(next.format); filtersChanged(next);
  }

  return <>
    <section className="page-heading search-heading">
      <div><div className="section-kicker">{locale === "en" ? "LOOK CLOSER" : "ရှာဖွေလေ့လာရန်"}</div><h1>{t.searchTitle}</h1><p>{t.searchHint}</p></div>
      <span className="heading-index">S / 01</span>
    </section>
    <div className="search-layout">
      <aside className="filters-panel">
        <div className="filter-group"><label>{t.language}</label><select value={language} onChange={(event) => setFilter({ language: event.target.value as FilterState["language"], format })}><option value="all">{t.allLanguages}</option><option value="en">{t.english}</option><option value="my">{t.myanmar}</option></select></div>
        <div className="filter-group"><label>{t.format}</label><select value={format} onChange={(event) => setFilter({ language, format: event.target.value as FilterState["format"] })}><option value="all">{t.allFormats}</option><option value="book">{t.books}</option><option value="talk">{t.talks}</option><option value="video">{t.videos}</option></select></div>
        <button className="clear-filters" onClick={() => setFilter({ language: "all", format: "all" })}>{t.clear}</button>
      </aside>
      <section className="search-results" aria-live="polite">
        <div className="results-bar"><span>{String(items.length).padStart(2, "0")} {t.results}</span><span>{query ? `“${query}”` : (locale === "en" ? "All selections" : "ရွေးချယ်မှုအားလုံး")}</span></div>
        {items.length ? <div className="results-list">{items.map((item, index) => <ResultRow key={item.id} item={item} catalog={catalog} locale={locale} t={t} index={index + 1} onOpen={() => onOpenItem(item.id)} onTeacher={() => onOpenTeacher(item.teacherIds[0])} />)}</div> : <div className="empty-state"><span className="empty-orbit" /><h2>{t.noMatches}</h2><button className="text-arrow" onClick={() => setFilter({ language: "all", format: "all" })}>{t.clear}<Icon name="arrow" /></button></div>}
      </section>
    </div>
    <SourceSections catalog={catalog} locale={locale} />
  </>;
}

function ResultRow({ item, catalog, locale, t, index, onOpen, onTeacher }: { item: LibraryItem; catalog: CatalogRelease; locale: Locale; t: Record<string, string>; index: number; onOpen: () => void; onTeacher: () => void }) {
  const teacher = catalog.teachers.find((entry) => item.teacherIds.includes(entry.id));
  return <article className="result-row">
    <span className="result-index">{String(index).padStart(2, "0")}</span>
    <button className="result-mini-cover" onClick={onOpen}><span className={`mini-cover art-${item.cover}`}><span className="cover-lotus"><i /><i /><i /><i /><i /></span></span></button>
    <div className="result-main"><button className="result-title" onClick={onOpen}>{item.title}</button><button className="result-teacher" onClick={onTeacher}>{teacher?.name ?? "Dhamma Download"}</button>{item.subtitle && <p>{item.subtitle}</p>}</div>
    <div className="result-tags"><span>{formatTitle(item.format, locale)}</span><span>{item.language === "en" ? t.english : item.language === "my" ? t.myanmar : "Pāli"}</span></div>
    <button className="row-arrow" onClick={onOpen} aria-label={`${t.openItem}: ${item.title}`}><Icon name="arrow" /></button>
  </article>;
}

function LibraryPage({ catalog, t, bookmarks, progress, savedAssets, onOpenItem, onRemoveBookmark, onRemoveDownload }: { catalog: CatalogRelease; t: Record<string, string>; bookmarks: Bookmark[]; progress: Progress[]; savedAssets: SavedAsset[]; onOpenItem: (id: string) => void; onRemoveBookmark: (bookmark: Bookmark) => void; onRemoveDownload: (saved: SavedAsset) => void }) {
  const items = new Map(catalog.items.map((item) => [item.id, item]));
  const [tab, setTab] = useState<"progress" | "bookmarks" | "downloads">("progress");
  const rows = tab === "progress" ? [...progress].sort((a, b) => b.updatedAt - a.updatedAt).map((entry) => ({ type: "progress" as const, entry, item: items.get(entry.itemId) }))
    : tab === "bookmarks" ? [...bookmarks].sort((a, b) => b.updatedAt - a.updatedAt).map((entry) => ({ type: "bookmark" as const, entry, item: items.get(entry.itemId) }))
      : [...savedAssets].sort((a, b) => b.savedAt - a.savedAt).map((entry) => ({ type: "download" as const, entry, item: items.get(entry.itemId) }));

  return <>
    <section className="page-heading library-heading"><div><div className="section-kicker">{t.guest}</div><h1>{t.library}</h1><p>{t.storage}</p></div><span className="heading-index">L / 03</span></section>
    <div className="library-tabs" role="tablist" aria-label={t.library}>
      <button role="tab" aria-selected={tab === "progress"} onClick={() => setTab("progress")}><Icon name="clock" />{t.inProgress}<b>{progress.length}</b></button>
      <button role="tab" aria-selected={tab === "bookmarks"} onClick={() => setTab("bookmarks")}><Icon name="bookmark" />{t.bookmarks}<b>{bookmarks.length}</b></button>
      <button role="tab" aria-selected={tab === "downloads"} onClick={() => setTab("downloads")}><Icon name="download" />{t.downloads}<b>{savedAssets.length}</b></button>
    </div>
    <section className="library-content" role="tabpanel">
      {!rows.length ? <div className="empty-state library-empty"><span className="empty-orbit"><Icon name={tab === "progress" ? "clock" : tab === "bookmarks" ? "bookmark" : "download"} /></span><h2>{tab === "progress" ? t.emptyLibrary : tab === "bookmarks" ? t.noBookmarks : t.noDownloads}</h2><p>{t.emptyLibrarySub}</p></div> : rows.map((row) => {
        if (!row.item) return null;
        const entry = row.entry;
        const location = "location" in entry ? entry.location : 0;
        const saved = row.type === "download" ? entry as SavedAsset : undefined;
        return <article className="library-row" key={row.type === "download" ? saved?.assetId : "id" in entry ? entry.id : row.item.id}>
          <button className="result-mini-cover" onClick={() => onOpenItem(row.item!.id)}><span className={`mini-cover art-${row.item.cover}`}><span className="cover-lotus"><i /><i /><i /><i /><i /></span></span></button>
          <div className="library-row-copy"><span className="section-kicker">{row.type === "progress" ? t.inProgress : row.type === "bookmark" ? t.bookmarks : t.downloads}</span><button className="result-title" onClick={() => onOpenItem(row.item!.id)}>{row.item.title}</button><span className="result-teacher">{row.type === "download" ? `${Math.ceil((saved?.sizeBytes ?? 0) / (1024 * 1024))} MB · ${t.offline}` : row.type === "bookmark" ? `${t.page} ${location}` : row.item.format === "book" ? `${t.page} ${location}` : t.resume}</span></div>
          <button className="text-arrow library-open" onClick={() => onOpenItem(row.item!.id)}>{t.openItem}<Icon name="arrow" /></button>
          {row.type === "bookmark" && <button className="icon-button remove-row" onClick={() => onRemoveBookmark(entry as Bookmark)} aria-label={t.remove}><span aria-hidden="true">×</span></button>}
          {saved && <button className="icon-button remove-row" onClick={() => onRemoveDownload(saved)} aria-label={t.remove}><span aria-hidden="true">×</span></button>}
        </article>;
      })}
    </section>
  </>;
}

function ItemPage({ item, catalog, locale, t, teachers, bookmarks, progress, savedAssets, downloadState, onNavigate, onBookmark, onSaveProgress, onDownload, onRemoveDownload, onPlay }: { item?: LibraryItem; catalog: CatalogRelease; locale: Locale; t: Record<string, string>; teachers: Map<string, Teacher>; bookmarks: Bookmark[]; progress: Progress[]; savedAssets: SavedAsset[]; downloadState: Record<string, DownloadState>; onNavigate: (path: string) => void; onBookmark: (item: LibraryItem, location: number, assetId?: string) => void; onSaveProgress: (itemId: string, location: number, assetId?: string) => void; onDownload: (asset: Asset, item: LibraryItem) => void; onRemoveDownload: (saved: SavedAsset) => void; onPlay: (assetId: string, itemId: string) => void }) {
  const [pageInput, setPageInput] = useState("");
  const [activePage, setActivePage] = useState<number | null>(null);
  if (!item) return <div className="empty-state"><h1>Item not found</h1><button className="button button-dark" onClick={() => onNavigate("/")}>{t.back}</button></div>;
  const itemAssets = item.assetIds.map((id) => catalog.assets.find((asset) => asset.id === id)).filter((asset): asset is Asset => Boolean(asset));
  const teacherNames = item.teacherIds.map((id) => teachers.get(id)).filter((teacher): teacher is Teacher => Boolean(teacher));
  const previous = progress.find((entry) => entry.itemId === item.id);
  const page = activePage ?? Math.max(1, Math.floor(previous?.location ?? 1));
  const currentBookmark = bookmarks.find((bookmark) => bookmark.itemId === item.id && bookmark.location === page);
  const collection = item.collectionId ? catalog.collections.find((entry) => entry.id === item.collectionId) : undefined;
  const source = sourceUrl(item, catalog);
  const availableAsset = itemAssets.find((asset) => asset.kind === "pdf" || asset.kind === "video");
  const savedAvailable = availableAsset ? savedAssets.find((entry) => entry.assetId === availableAsset.id && entry.revision === availableAsset.revision) : undefined;
  const localUrl = savedAvailable ? `/_local/${encodeURIComponent(savedAvailable.fileName)}` : null;
  const download = availableAsset ? downloadState[availableAsset.id] : undefined;
  const streamableAudio = itemAssets.find((asset) => asset.kind === "audio" && asset.mediaType === "audio/mpeg");
  const savedAudio = streamableAudio ? savedAssets.find((entry) => entry.assetId === streamableAudio.id && entry.revision === streamableAudio.revision) : undefined;
  const audioState = streamableAudio ? downloadState[streamableAudio.id] : undefined;

  return <>
    <div className="detail-back"><button className="text-arrow" onClick={() => onNavigate("/")}><span aria-hidden="true">←</span>{t.back}</button><span className="detail-crumb">{formatTitle(item.format, locale)}</span></div>
    <section className="detail-top">
      <div className="detail-cover"><Cover item={item} index={1} /></div>
      <div className="detail-main">
        <div className="section-kicker">{item.language === "en" ? t.english : item.language === "my" ? t.myanmar : "Pāli"} · {formatTitle(item.format, locale)}</div>
        <h1>{item.title}</h1>
        {item.originalTitle && item.originalTitle !== item.title && <p className="original-title">{item.originalTitle}</p>}
        <p className="detail-subtitle">{item.subtitle ?? (collection ? collection.title : t.study)}</p>
        <div className="detail-teachers">{teacherNames.map((teacher, index) => <button key={teacher.id} onClick={() => onNavigate(`/teacher/${encodeURIComponent(teacher.id)}`)}>{index ? ", " : `${t.by} `}{teacher.name}</button>)}</div>
        <div className="topic-tags">{item.topics.map((topic) => <span key={topic}>{topic}</span>)}</div>
        <div className="detail-actions">
          {streamableAudio && <button className="button button-dark" onClick={() => onPlay(streamableAudio.id, item.id)}><Icon name="play" />{t.listen}</button>}
          {availableAsset?.kind === "pdf" && <button className="button button-dark" onClick={() => document.getElementById("reader")?.scrollIntoView({ behavior: "smooth", block: "start" })}><Icon name="book" />{t.read}</button>}
          <a className="button button-outline" href={source} target="_blank" rel="noreferrer"><Icon name="external" />{t.openSource}</a>
        </div>
        <p className="attribution"><span className="attribution-mark" aria-hidden="true">◎</span>{t.source} · <a href={source} target="_blank" rel="noreferrer">{t.openNew}</a></p>
      </div>
      <div className="detail-side-note"><span>APPAMĀDA</span><strong>सचेत</strong><small>ATTENTIVE · PRESENT</small></div>
    </section>

    <section className="detail-content-grid">
      <div className="reader-column">
        {availableAsset?.kind === "pdf" && <section id="reader" className="reader-shell">
          <div className="reader-toolbar"><div><span className="section-kicker">{t.read}</span><strong>{savedAvailable ? t.offline : t.online}</strong></div><div className="reader-controls">
            <label className="page-field">{t.page}<input type="number" min="1" value={pageInput} onChange={(event) => setPageInput(event.target.value)} onKeyDown={(event) => event.key === "Enter" && jumpToPage()} aria-label={t.page} /><button className="button-small" onClick={jumpToPage}>{t.jump}</button></label>
            <button className={`bookmark-action ${currentBookmark ? "is-saved" : ""}`} onClick={() => onBookmark(item, page, availableAsset.id)} aria-pressed={Boolean(currentBookmark)}><Icon name="bookmark" /><span>{currentBookmark ? t.bookmarked : t.bookmark}</span></button>
          </div></div>
          <div className="pdf-frame-wrap">{localUrl || availableAsset.activeUrl ? <iframe title={`${t.read}: ${item.title}`} src={`${localUrl ?? availableAsset.activeUrl}#page=${page}&toolbar=1&navpanes=0`} loading="lazy" /> : <div className="reader-unavailable"><Icon name="book" /><p>{locale === "en" ? "Open the source page to read this document." : "ဖတ်ရှုရန် မူရင်းစာမျက်နှာကို ဖွင့်ပါ။"}</p></div>}</div>
          {savedAvailable && <div className="reader-offline-note"><Icon name="check" />{t.savedOnDevice}<span> · {Math.ceil(savedAvailable.sizeBytes / (1024 * 1024))} MB</span></div>}
        </section>}
        {item.format === "talk" && <section className="talk-note"><div className="talk-note-icon"><Icon name="play" /></div><div><div className="section-kicker">{locale === "en" ? "A LISTENING NOTE" : "နာယူရန်မှတ်စု"}</div><h2>{locale === "en" ? "Listen at your own pace." : "ကိုယ်ပိုင်အရှိန်ဖြင့် နာယူပါ။"}</h2><p>{locale === "en" ? "Your listening position is remembered on this device. If an original recording cannot play here, use the source page to hear it there." : "နာယူနေရာကို ဤစက်တွင် မှတ်ထားပါသည်။ မူရင်းအသံဖိုင်ကို ဤနေရာတွင် ဖွင့်မရပါက အရင်းအမြစ်စာမျက်နှာတွင် နာယူနိုင်ပါသည်။"}</p></div></section>}
        {collection && <section className="collection-note"><div className="section-kicker">{t.collections}</div><button className="collection-note-title" onClick={() => onNavigate(`/collection/${encodeURIComponent(collection.id)}`)}>{collection.title}<Icon name="arrow" /></button><span>{String(collection.itemIds.length).padStart(2, "0")} {locale === "en" ? "items in this selection" : "ခု"}</span></section>}
      </div>
      <aside className="detail-tools">
        <div className="tool-card"><div className="section-kicker">{t.downloads}</div><h3>{savedAvailable ? t.savedOnDevice : t.save}</h3><p>{locale === "en" ? "Keep this item for a time without a connection." : "အင်တာနက်မရှိချိန်အတွက် ဤအကြောင်းအရာကို သိမ်းဆည်းပါ။"}</p>
          {availableAsset && (savedAvailable ? <button className="button button-outline tool-button" onClick={() => onRemoveDownload(savedAvailable)}><Icon name="check" />{t.remove}</button> : <button className="button button-outline tool-button" onClick={() => onDownload(availableAsset, item)} disabled={Boolean(download?.progress && download.progress < 1)}><Icon name="download" />{download?.progress ? `${Math.round(download.progress * 100)}%` : t.save}</button>)}
          {download?.error && <p className="inline-error" role="status">{download.error}</p>}
          {audioState?.error && <p className="inline-error" role="status">{audioState.error}</p>}
          {savedAudio && <p className="download-success"><Icon name="check" />{t.savedOnDevice}</p>}
          {streamableAudio && !savedAudio && <button className="quiet-download" onClick={() => onDownload(streamableAudio, item)}><Icon name="download" />{locale === "en" ? "Also save this recording" : "အသံဖိုင်ကိုလည်း သိမ်းရန်"}</button>}
        </div>
        <div className="tool-card"><div className="section-kicker">{t.reading}</div><h3>{item.format === "book" ? `${t.page} ${page}` : t.study}</h3><p>{previous ? t.resume : locale === "en" ? "Your progress is kept privately on this device." : "သင်လေ့လာသည့်အခြေအနေကို ဤစက်တွင်သာ သိမ်းထားသည်။"}</p><button className={`bookmark-action ${currentBookmark ? "is-saved" : ""}`} onClick={() => onBookmark(item, page, availableAsset?.id)} aria-pressed={Boolean(currentBookmark)}><Icon name="bookmark" />{currentBookmark ? t.bookmarked : t.bookmark}</button></div>
        <div className="source-mini"><span className="source-mini-mark">D</span><span>{t.source}</span><a href="https://www.dhammadownload.com/" target="_blank" rel="noreferrer" aria-label={t.openNew}><Icon name="external" /></a></div>
      </aside>
    </section>
    {catalog.items.filter((candidate) => candidate.id !== item.id && candidate.topics.some((topic) => item.topics.includes(topic))).length > 0 && <section className="related-section"><div className="section-heading"><div><div className="section-kicker">{t.study}</div><h2>{locale === "en" ? "Continue with a related teaching" : "ဆက်စပ်သင်ကြားချက်များ"}</h2></div></div><div className="related-row">{catalog.items.filter((candidate) => candidate.id !== item.id && candidate.topics.some((topic) => item.topics.includes(topic))).slice(0, 3).map((candidate, index) => <CatalogCard key={candidate.id} item={candidate} catalog={catalog} locale={locale} index={index + 1} onOpen={() => onNavigate(`/item/${encodeURIComponent(candidate.id)}`)} onTeacher={() => candidate.teacherIds[0] && onNavigate(`/teacher/${encodeURIComponent(candidate.teacherIds[0])}`)} saved={savedAssets.some((entry) => candidate.assetIds.includes(entry.assetId))} />)}</div></section>}
  </>;

  function jumpToPage() {
    if (!item) return;
    const next = Math.max(1, Math.floor(Number(pageInput) || 1));
    setActivePage(next); setPageInput(""); onSaveProgress(item.id, next, availableAsset?.id);
  }
}

function TeacherPage({ teacher, catalog, locale, t, onOpenItem }: { teacher?: Teacher; catalog: CatalogRelease; locale: Locale; t: Record<string, string>; onOpenItem: (id: string) => void }) {
  if (!teacher) return <div className="empty-state"><h1>Teacher not found</h1></div>;
  const items = teacher.itemIds.map((id) => catalog.items.find((item) => item.id === id)).filter((item): item is LibraryItem => Boolean(item));
  return <>
    <section className="teacher-hero"><div className="teacher-hero-portrait"><span>{teacher.name.slice(0, 1)}</span><i /></div><div><div className="section-kicker">{t.teachers} · {String(items.length).padStart(2, "0")} {t.results}</div><h1>{teacher.name}</h1><p>{locale === "en" ? "Teachings preserved in the Dhamma Download catalogue." : "Dhamma Download စာရင်းတွင် ထိန်းသိမ်းထားသော သင်ကြားချက်များ။"}</p><a href={teacher.sourceUrl} target="_blank" rel="noreferrer" className="text-arrow">{t.openSource}<Icon name="external" /></a></div></section>
    <section className="teacher-library"><div className="section-heading"><div><div className="section-kicker">{t.collections}</div><h2>{locale === "en" ? "Teachings & reading" : "သင်ကြားချက်နှင့် စာဖတ်ရန်"}</h2></div></div><div className="results-list">{items.map((item, index) => <ResultRow key={item.id} item={item} catalog={catalog} locale={locale} t={t} index={index + 1} onOpen={() => onOpenItem(item.id)} onTeacher={() => undefined} />)}</div></section>
  </>;
}

function CollectionPage({ collection, catalog, locale, t, onOpenItem }: { collection?: CatalogRelease["collections"][number]; catalog: CatalogRelease; locale: Locale; t: Record<string, string>; onOpenItem: (id: string) => void }) {
  if (!collection) return <div className="empty-state"><h1>{t.collections}</h1></div>;
  const items = collection.itemIds.map((id) => catalog.items.find((item) => item.id === id)).filter((item): item is LibraryItem => Boolean(item));
  const teachers = collection.teacherIds.map((id) => catalog.teachers.find((teacher) => teacher.id === id)).filter((teacher): teacher is Teacher => Boolean(teacher));
  return <>
    <section className="collection-hero"><div className="collection-hero-icon"><span className="cover-lotus"><i /><i /><i /><i /><i /></span></div><div><div className="section-kicker">{t.collections} · {collection.language === "en" ? t.english : t.myanmar}</div><h1>{collection.title}</h1><p>{t.by} {teachers.map((teacher) => teacher.name).join(", ")}</p><a className="text-arrow" href={collection.sourceUrl} target="_blank" rel="noreferrer">{t.openSource}<Icon name="external" /></a></div></section>
    <section className="teacher-library"><div className="results-list">{items.map((item, index) => <ResultRow key={item.id} item={item} catalog={catalog} locale={locale} t={t} index={index + 1} onOpen={() => onOpenItem(item.id)} onTeacher={() => undefined} />)}</div></section>
  </>;
}

function SourcesPage({ catalog, locale, t }: { catalog: CatalogRelease; locale: Locale; t: Record<string, string> }) {
  return <>
    <section className="page-heading"><div><div className="section-kicker">{t.source}</div><h1>{t.sources}</h1><p>{locale === "en" ? "Browse the original catalogue or open an external learning experience." : "မူရင်းစာရင်းမှ ရွေးချယ်ပါ သို့မဟုတ် ပြင်ပသင်တန်းကို ဖွင့်ပါ။"}</p></div><span className="heading-index">S / 02</span></section>
    <SourceSections catalog={catalog} locale={locale} />
    <div className="source-directory"><div className="section-kicker">{locale === "en" ? "THE FULL SOURCE" : "မူရင်းစာမျက်နှာ"}</div><h2>{locale === "en" ? "Dhamma Download" : "ဓမ္မဒေါင်းလုပ်"}</h2><p>{t.aboutSource}</p><a className="button button-dark" href="https://www.dhammadownload.com/" target="_blank" rel="noreferrer">{t.openSource}<Icon name="external" /></a></div>
    <p className="source-coverage-note">{locale === "en" ? "This is a first sample selection. Coverage across all source sections is still being inventoried; opening an index takes you to the original site." : "ဤစာရင်းသည် ပထမနမူနာဖြစ်သည်။ အရင်းအမြစ်ကဏ္ဍအားလုံးကို စိစစ်နေဆဲဖြစ်ပြီး index များကို မူရင်းဆိုက်တွင် ဖွင့်နိုင်ပါသည်။"}</p>
  </>;
}

function SourceSections({ catalog, locale }: { catalog: CatalogRelease; locale: Locale }) {
  return <div className="source-grid">{catalog.sections.map((section, index) => <a className="source-tile" key={section.id} href={section.href} target="_blank" rel="noreferrer"><span className="source-number">{String(index + 1).padStart(2, "0")}</span><span className="source-tile-copy"><strong>{section.title}</strong><small>{section.type === "external" ? (locale === "en" ? "External experience" : "ပြင်ပအတွေ့အကြုံ") : (locale === "en" ? "Original index" : "မူရင်းအညွှန်း")}</small></span><Icon name="external" /></a>)}</div>;
}

function PlayerDock({ item, asset, url, catalog, locale, t, progress, audioRef, error, onError, onProgress }: { item?: LibraryItem; asset?: Asset; url?: string; catalog: CatalogRelease; locale: Locale; t: Record<string, string>; progress: Progress[]; audioRef: RefObject<HTMLAudioElement | null>; error: boolean; onError: () => void; onProgress: (itemId: string, location: number, assetId?: string) => void }) {
  const savedAtRef = useRef(0);
  useEffect(() => { savedAtRef.current = 0; }, [url]);
  const teacherNames = item?.teacherIds.map((id) => catalog.teachers.find((teacher) => teacher.id === id)?.name).filter((name): name is string => Boolean(name));
  const priorProgress = item && asset ? progress.find((entry) => entry.itemId === item.id && entry.assetId === asset.id) : undefined;
  function updateProgress(audio: HTMLAudioElement) {
    if (!item || !asset || !Number.isFinite(audio.currentTime)) return;
    const now = Date.now();
    if (audio.paused && now - savedAtRef.current < 2500) return;
    if (!audio.paused && now - savedAtRef.current < 5000) return;
    savedAtRef.current = now;
    onProgress(item.id, audio.currentTime, asset.id);
  }
  return <div className={`player-dock ${item ? "has-track" : ""}`}>
    <div className="player-track"><span className="player-disc"><span /></span><span className="player-track-copy"><span className="section-kicker">{locale === "en" ? "NOW IN SESSION" : "ယခုနာယူနေသည်"}</span><strong>{item?.title ?? t.playerIdle}</strong><small>{teacherNames?.join(" · ") ?? "APPAMĀDA"}</small></span></div>
    {item && asset && url && <audio ref={audioRef} className="audio-controls" controls autoPlay preload="metadata" src={url} onTimeUpdate={(event) => updateProgress(event.currentTarget)} onPause={(event) => updateProgress(event.currentTarget)} onLoadedMetadata={(event) => {
      const prior = priorProgress?.location ?? 0;
      if (prior > 0 && (!Number.isFinite(event.currentTarget.duration) || event.currentTarget.duration > prior)) event.currentTarget.currentTime = prior;
    }} onError={onError} />}
    {error && <span className="player-error" role="status">{t.playError} {asset?.sourcePage && <a href={asset.sourcePage} target="_blank" rel="noreferrer">{t.openSource}</a>}</span>}
    {!item && <div className="player-idle-mark"><span /><span /><span /><span /><span /><span /><span /></div>}
    <div className="player-trailing"><span className="audio-note">{item ? t.storage : (locale === "en" ? "Your private listening space" : "သင့်ကိုယ်ပိုင်နာယူရာ")}</span><span className="player-sound" aria-hidden="true"><i /><i /><i /><i /><i /></span></div>
  </div>;
}
