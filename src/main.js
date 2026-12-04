import workerSrc from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import "./styles.css";
import { detectLanguage, translatedLanguageName, translator } from "./i18n.js";
import { apiUrl, cacheKey, clampPage, formatBytes, searchBooks } from "./utils.js";
import {
  allStoredBooks, cachedAsset, cachedKeys, cachedSize, clearPdfCache, downloadAndCache,
  getCachedPdf, getPosition, getSetting, listBooks, listPositions, recoverOrphans,
  saveBooks, setPosition, setSetting,
} from "./storage.js";

const API_ORIGIN = (import.meta.env.VITE_APPAMADA_API_ORIGIN || window.APPAMADA_CONFIG?.apiOrigin || "").replace(/\/$/, "");
const PAGE_SIZE = 100;
const app = document.querySelector("#app");
const state = {
  appearancePreference: "system", languagePreference: "system", language: detectLanguage(), theme: "light",
  books: [], searchResults: null, query: "", nextCursor: null, searchCursor: null,
  visibleLimit: 50, loading: false, loadingMore: false, online: navigator.onLine,
  screen: "books", settingsOpen: false, modal: null, lastPosition: null, offlineAssets: new Map(),
  reader: null, toastTimer: null, queryTimer: null, listRequest: 0, lastRenderedLanguage: null, catalogSyncId: 0,
};
let t = translator(state.language);
let pdfjsModulePromise;

function loadPdfJs() {
  pdfjsModulePromise ||= import("pdfjs-dist").then((module) => {
    module.GlobalWorkerOptions.workerSrc = workerSrc;
    return module;
  });
  return pdfjsModulePromise;
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function tr(key, values) { return t(key, values); }

function relativeApi(path) { return apiUrl(path, API_ORIGIN); }

async function requestJSON(path, options = {}) {
  const response = await fetch(relativeApi(path), { ...options, headers: { Accept: "application/json", ...(options.headers || {}) } });
  let payload = {};
  try { payload = await response.json(); } catch { /* the error below remains useful for static-host responses */ }
  if (!response.ok) throw new Error(payload?.error?.message || `${response.status} ${response.statusText}`);
  return payload;
}

function setOnlineStatus() {
  state.online = navigator.onLine;
  const banner = document.querySelector("[data-network-banner]");
  if (banner) {
    banner.hidden = state.online;
    banner.textContent = tr("offlineNotice");
  }
}

function systemTheme() {
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyPreferences() {
  state.theme = state.appearancePreference === "system" ? systemTheme() : state.appearancePreference;
  state.language = state.languagePreference === "system" ? detectLanguage() : state.languagePreference;
  t = translator(state.language);
  document.documentElement.dataset.theme = state.theme;
  document.documentElement.lang = state.language === "my" ? "my" : "en";
  document.documentElement.style.colorScheme = state.theme;
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.content = state.theme === "dark" ? "#141513" : "#f6f6f2";
}

function setPreference(key, value) {
  if (state.screen === "books") state.restoreScroll = window.scrollY;
  const storageKey = key === "appearance" ? "appearancePreference" : "languagePreference";
  state[storageKey] = value;
  try { localStorage.setItem(`appamada.${key}`, value); } catch { /* IndexedDB remains the primary preference store. */ }
  setSetting(key, value).catch(() => {});
  applyPreferences();
  if (state.screen === "reader") renderReader();
  else renderBooks();
}

function showToast(message, kind = "status") {
  const region = document.querySelector("#announcements");
  if (!region) return;
  region.replaceChildren();
  const messageNode = document.createElement("div");
  messageNode.className = `toast toast-${kind}`;
  messageNode.setAttribute("role", kind === "error" ? "alert" : "status");
  messageNode.textContent = message;
  region.append(messageNode);
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => messageNode.remove(), 5200);
}

function setBusy(button, busy, label) {
  if (!button) return;
  button.disabled = busy;
  if (busy) {
    button.dataset.previousLabel = button.textContent;
    button.textContent = label;
  } else if (button.dataset.previousLabel) {
    button.textContent = button.dataset.previousLabel;
    delete button.dataset.previousLabel;
  }
}

function languageLabel(code) {
  return code === "my" ? tr("languageMyanmar") : code === "en" ? tr("languageEnglish") : tr("languageUnknown");
}

function isOffline(asset) {
  return state.offlineAssets.has(cacheKey(asset.id, asset.revision));
}

async function refreshOfflineIndex() {
  const entries = await cachedKeys().catch(() => []);
  state.offlineAssets = new Map(entries.map((entry) => [entry.cacheKey, entry]));
  if (state.screen === "books") renderBookResults();
}

async function fetchCatalogPage(query = "", cursor = null) {
  const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
  if (query) params.set("q", query);
  if (cursor) params.set("cursor", cursor);
  const payload = await requestJSON(`/v1/books?${params}`);
  await saveBooks(payload.items || []);
  return payload;
}

async function loadInitialCatalog() {
  const requestId = ++state.listRequest;
  state.loading = true;
  state.searchResults = null;
  try {
    const page = await fetchCatalogPage();
    if (requestId !== state.listRequest) return;
    state.books = page.items || [];
    state.nextCursor = page.nextCursor;
    state.catalogReady = !page.nextCursor;
    state.loading = false;
    renderBookResults();
    // Keep the whole catalog available for offline title and spelling search.
    syncRemainingCatalog(state.nextCursor);
  } catch (error) {
    state.loading = false;
    state.books = await allStoredBooks().catch(() => []);
    state.nextCursor = null;
    state.apiError = error;
    renderBookResults();
    if (!state.books.length) showToast(state.online ? tr("sourceUnavailable") : tr("emptyOffline"), "error");
  }
}

async function syncRemainingCatalog(cursor) {
  const syncId = ++state.catalogSyncId;
  let next = cursor;
  while (next && syncId === state.catalogSyncId && state.online) {
    try {
      const page = await fetchCatalogPage("", next);
      if (syncId !== state.catalogSyncId) return;
      const existing = new Set(state.books.map((book) => book.id));
      state.books.push(...page.items.filter((book) => !existing.has(book.id)));
      next = page.nextCursor;
      state.nextCursor = next;
      state.catalogReady = !next;
      if (state.screen === "books" && !state.query) renderBookResults();
    } catch {
      return;
    }
  }
}

async function runSearch(query) {
  const normalized = query.trim();
  state.query = normalized;
  state.visibleLimit = 50;
  state.loading = false;
  const requestId = ++state.listRequest;
  if (!normalized) {
    state.searchResults = null;
    state.searchCursor = null;
    state.searchLoading = false;
    renderBookResults();
    if (state.nextCursor && !state.catalogReady) syncRemainingCatalog(state.nextCursor);
    return;
  }
  state.searchLoading = true;
  renderBookResults();
  try {
    const page = await fetchCatalogPage(normalized);
    if (requestId !== state.listRequest) return;
    state.searchResults = page.items || [];
    state.searchCursor = page.nextCursor;
    state.searchLoading = false;
  } catch {
    const local = await listBooks().catch(() => []);
    if (requestId !== state.listRequest) return;
    state.searchResults = searchBooks(local, normalized);
    state.searchCursor = null;
    state.searchLoading = false;
  }
  renderBookResults();
}

async function loadMoreBooks() {
  if (state.query && state.searchCursor) {
    state.loadingMore = true;
    renderBookResults();
    try {
      const page = await fetchCatalogPage(state.query, state.searchCursor);
      state.searchResults.push(...page.items);
      state.searchCursor = page.nextCursor;
    } catch {
      showToast(tr("errorNetwork"), "error");
    } finally {
      state.loadingMore = false;
      renderBookResults();
    }
  } else if (!state.query && state.nextCursor && !state.catalogReady) {
    state.catalogSyncId += 1;
    state.loadingMore = true;
    renderBookResults();
    try {
      const page = await fetchCatalogPage("", state.nextCursor);
      const existing = new Set(state.books.map((book) => book.id));
      state.books.push(...page.items.filter((book) => !existing.has(book.id)));
      state.nextCursor = page.nextCursor;
      state.catalogReady = !page.nextCursor;
    } catch {
      showToast(tr("errorNetwork"), "error");
    } finally {
      state.loadingMore = false;
      renderBookResults();
    }
  } else {
    state.visibleLimit += 50;
    renderBookResults();
  }
}

function findLastBook() {
  if (!state.lastPosition) return null;
  const book = state.books.find((item) => item.id === state.lastPosition.bookId);
  if (!book) return state.lastPosition.bookSnapshot || null;
  return book;
}

function findAsset(book, assetId, revision) {
  if (!book?.assets) return null;
  return book.assets.find((asset) => asset.id === assetId && (!revision || asset.revision === revision)) ||
    book.assets.find((asset) => asset.id === assetId) || book.assets[0] || null;
}

function screenShell(title, subtitle = "") {
  return `<header class="site-header">
    <a class="wordmark" href="./" aria-label="${escapeHTML(tr("brand"))} ${escapeHTML(tr("books"))}"><span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i></span><span>${escapeHTML(tr("brand"))}</span></a>
    <div class="header-actions"><span class="quiet-label">${escapeHTML(subtitle)}</span><button class="icon-button settings-trigger" type="button" data-action="settings" aria-label="${escapeHTML(tr("settingsLabel"))}" title="${escapeHTML(tr("settings"))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8.2a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6Zm8.1 4.9a8.3 8.3 0 0 0 0-2.2l1.5-1.2-1.5-2.7-1.9.7a8.1 8.1 0 0 0-1.9-1.1L16 4.6h-3l-.5 2a8.1 8.1 0 0 0-2 .8l-1.8-1L7.1 9l1.4 1.4a7.8 7.8 0 0 0 0 2.2l-1.4 1.3 1.5 2.7 1.9-.7a8.1 8.1 0 0 0 1.9 1.1l.4 2.1h3l.5-2a8.1 8.1 0 0 0 2-.8l1.8 1 1.6-2.6-1.4-1.6Z"/></svg></button></div>
  </header>`;
}

function renderBooks() {
  state.screen = "books";
  const listTitle = tr("books");
  const priorScroll = state.restoreScroll;
  app.innerHTML = `${screenShell(listTitle, state.online ? tr("fullCatalog") : tr("cacheBadge"))}
    <main id="main" class="library-page">
      <section class="library-intro" aria-labelledby="page-title">
        <p class="eyebrow">${escapeHTML(tr("fullCatalog"))}</p>
        <h1 id="page-title">${escapeHTML(listTitle)}</h1>
        <p class="intro-copy">${state.language === "my" ? "ဖတ်ရှုရန်၊ သိမ်းဆည်းရန်နှင့် လိုအပ်သည့်အချိန်တွင် ပြန်ဖွင့်ရန်။" : "A quiet place to find, read, and keep the books you return to."}</p>
      </section>
      <div class="network-banner" data-network-banner role="status" ${state.online ? "hidden" : ""}>${escapeHTML(tr("offlineNotice"))}</div>
      <section class="search-section" aria-label="${escapeHTML(tr("search"))}">
        <label class="search-box"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 4.5 4.5"/></svg><input id="book-search" type="search" autocomplete="off" placeholder="${escapeHTML(tr("searchPlaceholder"))}" aria-label="${escapeHTML(tr("searchLabel"))}" value="${escapeHTML(state.query)}"><kbd aria-hidden="true">⌘ K</kbd></label>
      </section>
      <section class="continue-section" id="continue-section" aria-labelledby="continue-title"></section>
      <section class="books-section" aria-labelledby="books-title">
        <div class="section-heading"><h2 id="books-title">${escapeHTML(listTitle)}</h2><span class="result-count" id="result-count"></span></div>
        <div id="book-results" aria-live="polite"></div>
      </section>
      <footer class="site-footer"><p>${escapeHTML(tr("copyright"))}</p><a href="https://www.dhammadownload.com/" target="_blank" rel="noopener noreferrer">Dhamma Download <span aria-hidden="true">↗</span></a></footer>
    </main>
    <div id="announcements" class="announcements" aria-live="polite" aria-atomic="true"></div>`;
  app.querySelector('[data-action="settings"]').addEventListener("click", openSettingsDialog);
  const search = app.querySelector("#book-search");
  search.addEventListener("input", () => {
    clearTimeout(state.queryTimer);
    const value = search.value;
    state.queryTimer = setTimeout(() => runSearch(value), 240);
  });
  search.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && search.value) {
      search.value = "";
      runSearch("");
    }
  });
  app.querySelector(".library-page").addEventListener("click", handleLibraryClick);
  app.querySelector(".library-page").addEventListener("submit", handleDialogSubmit);
  renderBookResults();
  if (priorScroll !== undefined) {
    requestAnimationFrame(() => { window.scrollTo({ top: priorScroll, behavior: "instant" }); delete state.restoreScroll; });
  }
  if (state.settingsOpen) openSettingsDialog();
}

function continueCardHTML() {
  const position = state.lastPosition;
  const book = findLastBook();
  if (!position || !book) return "";
  const asset = findAsset(book, position.assetId, position.revision);
  const title = book.title || position.title;
  const offline = asset && isOffline(asset);
  return `<article class="continue-card">
    <div class="continue-marker" aria-hidden="true"><span></span><span></span></div>
    <div class="continue-copy"><p class="eyebrow">${escapeHTML(tr("lastOpened"))}</p><h3>${escapeHTML(title)}</h3><p>${escapeHTML(tr("continueDescription", { title, page: position.page || 1 }))}</p></div>
    <button class="text-action" type="button" data-action="continue" aria-label="${escapeHTML(tr("continueDescription", { title, page: position.page || 1 }))}">${escapeHTML(tr("continue"))}<span aria-hidden="true">↗</span></button>
    ${offline ? `<span class="offline-pill"><span class="status-dot"></span>${escapeHTML(tr("availableOffline"))}</span>` : ""}
  </article>`;
}

function renderBookResults() {
  if (state.screen !== "books") return;
  const continueSection = document.querySelector("#continue-section");
  if (continueSection) {
    const content = continueCardHTML();
    continueSection.innerHTML = content ? `<h2 id="continue-title" class="visually-hidden">${escapeHTML(tr("continue"))}</h2>${content}` : "";
  }
  const resultsElement = document.querySelector("#book-results");
  const countElement = document.querySelector("#result-count");
  if (!resultsElement) return;
  const all = state.searchResults ?? state.books;
  const visible = all.slice(0, state.visibleLimit);
  if (countElement) countElement.textContent = all.length ? String(all.length) : "";
  if (state.loading || state.searchLoading) {
    resultsElement.innerHTML = `<div class="list-state"><span class="spinner" aria-hidden="true"></span><span>${escapeHTML(tr("loading"))}</span></div>`;
    return;
  }
  if (!visible.length) {
    const message = state.query ? tr("noBooks") : state.online ? tr("sourceUnavailable") : tr("emptyOffline");
    resultsElement.innerHTML = `<div class="empty-state"><span class="empty-mark" aria-hidden="true">∅</span><p>${escapeHTML(message)}</p>${state.online ? `<button class="secondary-button" type="button" data-action="refresh">${escapeHTML(tr("refresh"))}</button>` : ""}</div>`;
    return;
  }
  resultsElement.innerHTML = `<div class="book-list">${visible.map(bookRowHTML).join("")}</div>
    ${(state.searchCursor || state.nextCursor && !state.query || visible.length < all.length) ? `<div class="list-more"><button class="secondary-button" type="button" data-action="load-more" ${state.loadingMore ? "disabled" : ""}>${state.loadingMore ? escapeHTML(tr("loading")) : escapeHTML(tr("loadMore"))}</button></div>` : ""}`;
}

function bookRowHTML(book) {
  const assets = book.assets || [];
  const title = book.title || tr("title");
  const cached = assets.some(isOffline);
  const parts = assets.length > 1 ? `<span class="part-count">${escapeHTML(tr("availableParts", { count: assets.length }))}</span>` : "";
  const author = book.author ? `<span>${escapeHTML(book.author)}</span>` : "";
  const source = book.sourcePage ? `<a class="source-link" href="${escapeHTML(book.sourcePage)}" target="_blank" rel="noopener noreferrer">${escapeHTML(tr("source"))}<span aria-hidden="true">↗</span></a>` : "";
  return `<article class="book-row" data-book-id="${escapeHTML(book.id)}">
    <div class="book-info"><h3 class="book-title">${escapeHTML(title)}</h3>
      <div class="book-meta">${author}<span class="language-tag" aria-label="${escapeHTML(tr("languageLabel", { language: languageLabel(book.language) }))}">${escapeHTML(languageLabel(book.language))}</span>${parts}${cached ? `<span class="offline-pill"><span class="status-dot"></span>${escapeHTML(tr("availableOffline"))}</span>` : ""}</div>
      ${source}</div>
    <div class="book-actions"><button class="primary-button" type="button" data-action="view" data-book-id="${escapeHTML(book.id)}" aria-label="${escapeHTML(tr("viewBook", { title }))}" ${assets.length ? "" : "disabled"}>${escapeHTML(tr("view"))}</button>
      <button class="secondary-button" type="button" data-action="download" data-book-id="${escapeHTML(book.id)}" aria-label="${escapeHTML(tr("downloadBook", { title }))}" ${assets.length ? "" : "disabled"}>${escapeHTML(tr("download"))}</button>
      <button class="plain-button report-action" type="button" data-action="report" data-book-id="${escapeHTML(book.id)}" aria-label="${escapeHTML(tr("reportBook", { title }))}" ${assets.length ? "" : "disabled"}>${escapeHTML(tr("report"))}</button></div>
  </article>`;
}

function modalShell(content, className = "") {
  return `<dialog class="modal ${className}" id="app-modal" aria-labelledby="modal-title">${content}<form method="dialog" class="modal-close-wrap"><button class="icon-button modal-close" aria-label="${escapeHTML(tr("close"))}" value="close"><span aria-hidden="true">×</span></button></form></dialog>`;
}

function openSettingsDialog() {
  state.settingsOpen = true;
  if (state.screen === "books" && !document.querySelector("#app-modal")) {
    const wrapper = document.createElement("div");
    wrapper.innerHTML = settingsDialogHTML();
    app.append(wrapper.firstElementChild);
  } else if (state.screen === "reader") {
    const wrapper = document.createElement("div");
    wrapper.innerHTML = settingsDialogHTML();
    app.append(wrapper.firstElementChild);
  }
  const dialog = document.querySelector("#app-modal");
  if (!dialog) return;
  const existing = dialog.querySelector("#cache-usage");
  if (existing) cachedSize().then((size) => { if (existing.isConnected) existing.textContent = formatBytes(size); }).catch(() => { existing.textContent = tr("cacheSizeUnknown"); });
  const appearance = dialog.querySelector("#appearance");
  const language = dialog.querySelector("#interface-language");
  appearance?.addEventListener("change", () => setPreference("appearance", appearance.value));
  language?.addEventListener("change", () => setPreference("language", language.value));
  dialog.querySelector("[data-action='clear-cache']")?.addEventListener("click", async (event) => {
    if (!window.confirm(tr("clearCacheConfirm"))) return;
    setBusy(event.currentTarget, true, tr("loading"));
    await clearPdfCache();
    await refreshOfflineIndex();
    showToast(tr("cacheCleared"));
    dialog.close();
    state.settingsOpen = false;
    if (state.screen === "reader") renderReader(); else renderBooks();
  });
  dialog.addEventListener("close", () => { state.settingsOpen = false; dialog.remove(); }, { once: true });
  if (!dialog.open) dialog.showModal();
}

function settingsDialogHTML() {
  return modalShell(`<div class="modal-content settings-content">
    <p class="eyebrow">${escapeHTML(tr("brand"))}</p><h2 id="modal-title">${escapeHTML(tr("settings"))}</h2>
    <section class="setting-group"><label for="appearance">${escapeHTML(tr("appearance"))}</label><p>${escapeHTML(tr("appearanceHelp"))}</p><select id="appearance" aria-label="${escapeHTML(tr("appearanceLabel"))}"><option value="system" ${state.appearancePreference === "system" ? "selected" : ""}>${escapeHTML(tr("system"))}</option><option value="light" ${state.appearancePreference === "light" ? "selected" : ""}>${escapeHTML(tr("light"))}</option><option value="dark" ${state.appearancePreference === "dark" ? "selected" : ""}>${escapeHTML(tr("dark"))}</option></select></section>
    <section class="setting-group"><label for="interface-language">${escapeHTML(tr("language"))}</label><p>${escapeHTML(tr("languageHelp"))}</p><select id="interface-language" aria-label="${escapeHTML(tr("languagePreferenceLabel"))}"><option value="system" ${state.languagePreference === "system" ? "selected" : ""}>${escapeHTML(tr("system"))}</option><option value="en" ${state.languagePreference === "en" ? "selected" : ""}>English</option><option value="my" ${state.languagePreference === "my" ? "selected" : ""}>မြန်မာ</option></select></section>
    <section class="setting-group cache-setting"><div><h3>${escapeHTML(tr("cacheTitle"))}</h3><p>${escapeHTML(tr("cacheHelp"))}</p></div><div class="cache-usage"><span>${escapeHTML(tr("cacheUsage"))}</span><strong id="cache-usage">…</strong></div><button class="secondary-button" type="button" data-action="clear-cache">${escapeHTML(tr("clearCache"))}</button></section>
    <p class="setting-footnote">${escapeHTML(tr("settingsSaved"))}</p>
  </div>`, "settings-modal");
}

function handleLibraryClick(event) {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const action = button.dataset.action;
  const book = state.books.find((item) => item.id === button.dataset.bookId) || (state.searchResults || []).find((item) => item.id === button.dataset.bookId);
  if (action === "settings") openSettingsDialog();
  if (action === "refresh") loadInitialCatalog();
  if (action === "load-more") loadMoreBooks();
  if (action === "view" && book) chooseAsset(book, "view");
  if (action === "download" && book) chooseAsset(book, "download");
  if (action === "report" && book) openReport(book);
  if (action === "continue") continueReading();
  if (action === "choose-asset") {
    const chosen = state.modal?.book?.assets?.find((item) => item.id === button.dataset.assetId);
    const actionName = state.modal?.action;
    closeModal();
    if (chosen && actionName === "view") openReader(state.modal?.book || book, chosen);
    else if (chosen) saveExport(state.modal?.book, chosen);
  }
}

function chooseAsset(book, action) {
  if (!book.assets?.length) return;
  if (book.assets.length === 1) {
    if (action === "view") openReader(book, book.assets[0]);
    else saveExport(book, book.assets[0]);
    return;
  }
  state.modal = { type: "parts", book, action };
  const list = book.assets.map((asset, index) => `<button class="part-option" type="button" data-action="choose-asset" data-asset-id="${escapeHTML(asset.id)}"><span class="part-number">${String(index + 1).padStart(2, "0")}</span><span>${escapeHTML(asset.label || tr("part", { count: index + 1 }))}</span><span class="part-open" aria-hidden="true">↗</span></button>`).join("");
  app.insertAdjacentHTML("beforeend", modalShell(`<div class="modal-content part-content"><p class="eyebrow">${escapeHTML(tr("partsLabel"))}</p><h2 id="modal-title">${escapeHTML(book.title)}</h2><p class="modal-description">${escapeHTML(tr("selectPart"))}</p><div class="part-options">${list}</div></div>`, "part-modal"));
  const dialog = document.querySelector("#app-modal");
  dialog.addEventListener("click", (event) => {
    const option = event.target.closest('[data-action="choose-asset"]');
    if (!option) return;
    const selection = state.modal;
    const chosen = selection?.book.assets.find((item) => item.id === option.dataset.assetId);
    closeModal();
    if (!chosen) return;
    if (selection.action === "view") openReader(selection.book, chosen);
    else saveExport(selection.book, chosen);
  });
  dialog.addEventListener("close", closeModal, { once: true });
  dialog.showModal();
}

function closeModal() {
  document.querySelector("#app-modal")?.close();
  document.querySelector("#app-modal")?.remove();
  state.modal = null;
}

async function ensureBook(bookId) {
  const stored = state.books.find((book) => book.id === bookId) || (state.searchResults || []).find((book) => book.id === bookId) || (await listBooks().catch(() => [])).find((book) => book.id === bookId);
  if (state.online) {
    try {
      const fresh = await requestJSON(`/v1/books/${encodeURIComponent(bookId)}`);
      await saveBooks([fresh]);
      const index = state.books.findIndex((book) => book.id === bookId);
      if (index >= 0) state.books[index] = fresh;
      return fresh;
    } catch { /* a cached catalog entry still supports an offline reopen */ }
  }
  return stored || null;
}

async function continueReading() {
  if (!state.lastPosition) return;
  const book = await ensureBook(state.lastPosition.bookId);
  if (!book) {
    showToast(tr("offlineCacheMissing"), "error");
    return;
  }
  const asset = findAsset(book, state.lastPosition.assetId, state.lastPosition.revision);
  if (!asset) {
    showToast(tr("offlineCacheMissing"), "error");
    return;
  }
  openReader(book, asset, state.lastPosition);
}

function rememberListPosition() {
  if (state.screen === "books") {
    state.listScroll = window.scrollY;
    try { sessionStorage.setItem("appamada.list-scroll", String(window.scrollY)); } catch { /* optional */ }
  }
}

function openReader(book, asset, position = null) {
  if (!book || !asset) return;
  rememberListPosition();
  state.screen = "reader";
  state.settingsOpen = false;
  const hash = `#reader/${encodeURIComponent(book.id)}/${encodeURIComponent(asset.id)}`;
  history.pushState({ appamadaReader: true }, "", `${location.pathname}${location.search}${hash}`);
  state.reader = { book, asset, document: null, page: position?.page || 1, pageCount: null,
    zoom: position?.zoom || 1, rotation: position?.rotation || 0, outline: null, loading: true,
    error: null, renderTask: null, renderVersion: 0, cacheMessage: "", contentsOpen: false, prefetch: new Set() };
  renderReader();
  loadReaderDocument(position?.page || 1);
}

function readerToolbarHTML(reader) {
  const book = reader.book;
  const asset = reader.asset;
  const title = book.title;
  return `<header class="reader-header">
    <button class="reader-back icon-button" data-action="reader-back" type="button" aria-label="${escapeHTML(tr("backToBooks"))}" title="${escapeHTML(tr("backToBooks"))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14.5 5-7 7 7 7"/></svg></button>
    <div class="reader-heading"><span>${escapeHTML(tr("reading"))}</span><h1>${escapeHTML(title)}${asset.label ? ` <span class="reader-part">· ${escapeHTML(asset.label)}</span>` : ""}</h1></div>
    <div class="reader-main-controls" role="group" aria-label="${escapeHTML(tr("pageNavigation"))}">
      <button class="icon-button" type="button" data-action="prev-page" aria-label="${escapeHTML(tr("previousPage"))}" ${reader.page <= 1 ? "disabled" : ""}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14.5 5-7 7 7 7"/></svg></button>
      <form class="page-jump" data-form="page" novalidate><label class="visually-hidden" for="page-number">${escapeHTML(tr("pageInput"))}</label><input id="page-number" name="page" type="number" min="1" max="${reader.pageCount || ""}" value="${reader.page}" aria-describedby="page-count"><span id="page-count">/ ${reader.pageCount ?? "—"}</span></form>
      <button class="icon-button" type="button" data-action="next-page" aria-label="${escapeHTML(tr("nextPage"))}" ${reader.pageCount && reader.page >= reader.pageCount ? "disabled" : ""}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9.5 5 7 7-7 7"/></svg></button>
    </div>
    <div class="reader-tools" role="group" aria-label="${escapeHTML(tr("readerActions"))}">
      <button class="icon-button tool-label" type="button" data-action="zoom-out" aria-label="${escapeHTML(tr("zoomOut"))}" title="${escapeHTML(tr("zoomOut"))}"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.7" cy="10.7" r="6.5"/><path d="M16 16 21 21M7.5 10.7h6.4"/></svg></button>
      <span class="zoom-label" aria-live="polite">${Math.round(reader.zoom * 100)}%</span>
      <button class="icon-button tool-label" type="button" data-action="zoom-in" aria-label="${escapeHTML(tr("zoomIn"))}" title="${escapeHTML(tr("zoomIn"))}"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.7" cy="10.7" r="6.5"/><path d="M16 16 21 21M10.7 7.5v6.4m-3.2-3.2h6.4"/></svg></button>
      <button class="icon-button tool-label" type="button" data-action="rotate" aria-label="${escapeHTML(tr("rotate"))}" title="${escapeHTML(tr("rotate"))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14-4L4 9m0-5v5h5M4 13a8 8 0 0 0 14 4l2-2m0 5v-5h-5"/></svg></button>
      <button class="icon-button tool-label" type="button" data-action="contents" aria-label="${escapeHTML(tr("menuLabel"))}" title="${escapeHTML(tr("contents"))}" ${reader.outline?.length ? "" : "disabled"}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 6h14M5 12h14M5 18h14"/><circle cx="3" cy="6" r=".7"/><circle cx="3" cy="12" r=".7"/><circle cx="3" cy="18" r=".7"/></svg></button>
      <button class="icon-button settings-trigger" type="button" data-action="settings" aria-label="${escapeHTML(tr("settingsLabel"))}" title="${escapeHTML(tr("settings"))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8.2a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6Zm8.1 4.9a8.3 8.3 0 0 0 0-2.2l1.5-1.2-1.5-2.7-1.9.7a8.1 8.1 0 0 0-1.9-1.1L16 4.6h-3l-.5 2a8.1 8.1 0 0 0-2 .8l-1.8-1L7.1 9l1.4 1.4a7.8 7.8 0 0 0 0 2.2l-1.4 1.3 1.5 2.7 1.9-.7a8.1 8.1 0 0 0 1.9 1.1l.4 2.1h3l.5-2a8.1 8.1 0 0 0 2-.8l1.8 1 1.6-2.6-1.4-1.6Z"/></svg></button>
      <button class="reader-download primary-button" type="button" data-action="reader-download" aria-label="${escapeHTML(tr("downloadBook", { title }))}">${escapeHTML(tr("download"))}</button>
      <button class="reader-report plain-button" type="button" data-action="reader-report" aria-label="${escapeHTML(tr("reportBook", { title }))}">${escapeHTML(tr("report"))}</button>
    </div>
  </header>`;
}

function renderReader() {
  if (!state.reader) return;
  state.screen = "reader";
  const reader = state.reader;
  app.innerHTML = `${readerToolbarHTML(reader)}
    <main class="reader-main" id="main">
      <div class="reader-notice" id="reader-notice" role="status" ${reader.cacheMessage ? "" : "hidden"}>${escapeHTML(reader.cacheMessage)}</div>
      ${reader.contentsOpen ? outlineHTML(reader.outline || []) : ""}
      <section class="reader-canvas" aria-label="${escapeHTML(tr("reading"))}">
        <div class="pdf-status" id="pdf-status" role="status" ${reader.loading ? "" : "hidden"}><span class="spinner" aria-hidden="true"></span><span>${escapeHTML(tr("loadingPdf"))}</span></div>
        ${reader.error ? `<div class="pdf-error" role="alert"><p>${escapeHTML(reader.error)}</p><button type="button" class="secondary-button" data-action="retry-pdf">${escapeHTML(tr("retryPdf"))}</button><button type="button" class="plain-button" data-action="reader-report">${escapeHTML(tr("report"))}</button></div>` : ""}
        <div class="page-stage" id="page-stage" ${reader.error ? "hidden" : ""}><div class="pdf-page" id="pdf-page"><canvas aria-label="${escapeHTML(tr("page"))} ${reader.page}"></canvas><div class="textLayer" aria-label="PDF text"></div></div></div>
      </section>
      <div id="announcements" class="announcements" aria-live="polite" aria-atomic="true"></div>
    </main>`;
  app.querySelector(".reader-header").addEventListener("click", handleReaderClick);
  app.querySelector(".reader-header").addEventListener("submit", handleReaderSubmit);
  app.querySelector("#page-stage")?.addEventListener("click", handleReaderClick);
  app.querySelector(".reader-main")?.addEventListener("click", handleReaderClick);
  if (reader.contentsOpen) app.querySelector(".outline-panel")?.addEventListener("click", handleOutlineClick);
  if (reader.document && !reader.error) renderPdfPage();
  if (state.settingsOpen) openSettingsDialog();
}

function outlineHTML(outline) {
  if (!outline.length) return `<div class="outline-panel"><p>${escapeHTML(tr("noOutline"))}</p></div>`;
  const renderItems = (items, depth = 0) => items.map((item) => `<button class="outline-item" type="button" data-action="outline-entry" data-dest="${escapeHTML(encodeURIComponent(JSON.stringify(item.dest)))}" style="--depth:${Math.min(depth, 5)}"><span>${escapeHTML(item.title)}</span><span aria-hidden="true">↗</span></button>${item.items?.length ? renderItems(item.items, depth + 1) : ""}`).join("");
  return `<nav class="outline-panel" aria-label="${escapeHTML(tr("menuLabel"))}"><div class="outline-heading"><h2>${escapeHTML(tr("contents"))}</h2><button type="button" class="plain-button" data-action="contents">${escapeHTML(tr("menuClose"))}</button></div>${renderItems(outline)}</nav>`;
}

function handleReaderClick(event) {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const reader = state.reader;
  if (!reader) return;
  switch (button.dataset.action) {
    case "reader-back": history.back(); break;
    case "settings": openSettingsDialog(); break;
    case "prev-page": movePage(-1); break;
    case "next-page": movePage(1); break;
    case "zoom-out": changeZoom(-0.15); break;
    case "zoom-in": changeZoom(0.15); break;
    case "rotate": reader.rotation = (reader.rotation + 90) % 360; renderReader(); void persistReaderPosition(reader); break;
    case "contents": reader.contentsOpen = !reader.contentsOpen; renderReader(); break;
    case "reader-download": saveExport(reader.book, reader.asset); break;
    case "reader-report": openReport(reader.book, reader.asset); break;
    case "retry-pdf": reader.error = null; reader.loading = true; renderReader(); loadReaderDocument(reader.page); break;
  }
}

function handleReaderSubmit(event) {
  if (event.target.matches('[data-form="page"]')) {
    event.preventDefault();
    const value = new FormData(event.target).get("page");
    const page = clampPage(value, state.reader?.pageCount || 0);
    if (!page) { showToast(tr("pageJumpError"), "error"); return; }
    setReaderPage(page);
  }
}

async function handleOutlineClick(event) {
  const button = event.target.closest('[data-action="outline-entry"]');
  if (!button || !state.reader?.document) return;
  try {
    const dest = JSON.parse(decodeURIComponent(button.dataset.dest));
    const destination = typeof dest === "string" ? await state.reader.document.getDestination(dest) : dest;
    const pageRef = destination?.[0];
    const pageIndex = typeof pageRef === "number" ? pageRef : await state.reader.document.getPageIndex(pageRef);
    if (Number.isInteger(pageIndex)) {
      state.reader.contentsOpen = false;
      setReaderPage(pageIndex + 1);
    }
  } catch { showToast(tr("pageJumpError"), "error"); }
}

async function loadReaderDocument(initialPage = 1) {
  const reader = state.reader;
  if (!reader) return;
  reader.loading = true;
  reader.error = null;
  const asset = reader.asset;
  const cachePromise = downloadAndCache({ ...asset, bookId: reader.book.id }, relativeApi(asset.pdfPath), (bytes) => {
    reader.cacheMessage = `${tr("availableOffline")} · ${formatBytes(bytes)}`;
  }).then(async () => {
    await refreshOfflineIndex();
    if (state.reader === reader) {
      reader.cacheMessage = tr("availableOffline");
      const notice = document.querySelector("#reader-notice");
      if (notice) { notice.hidden = false; notice.textContent = reader.cacheMessage; }
    }
  }).catch((error) => {
    if (state.reader !== reader) return;
    reader.cacheMessage = "";
    if (error?.name === "QuotaExceededError" || /storage/i.test(error?.message || "")) {
      const notice = document.querySelector("#reader-notice");
      if (notice) { notice.hidden = false; notice.textContent = tr("cacheStorageError"); }
    }
  });
  try {
    const local = await getCachedPdf(asset);
    const pdfjs = await loadPdfJs();
    let loadingTask;
    const common = { cMapUrl: new URL(`${import.meta.env.BASE_URL}pdfjs/cmaps/`, location.href).toString(), cMapPacked: true,
      standardFontDataUrl: new URL(`${import.meta.env.BASE_URL}pdfjs/standard_fonts/`, location.href).toString(),
      wasmUrl: new URL(`${import.meta.env.BASE_URL}pdfjs/wasm/`, location.href).toString(), rangeChunkSize: 1024 * 1024 };
    if (local) {
      loadingTask = pdfjs.getDocument({ ...common, data: local });
    } else if (navigator.onLine) {
      loadingTask = pdfjs.getDocument({ ...common, url: relativeApi(asset.pdfPath), withCredentials: false });
    } else {
      throw new Error(tr("offlineCacheMissing"));
    }
    reader.loadingTask = loadingTask;
    reader.pdfjs = pdfjs;
    const pdf = await loadingTask.promise;
    if (state.reader !== reader) { await pdf.destroy(); return; }
    reader.document = pdf;
    reader.pageCount = pdf.numPages;
    reader.page = Math.min(Math.max(1, initialPage), pdf.numPages);
    reader.loading = false;
    reader.error = null;
    reader.outline = await pdf.getOutline().catch(() => null);
    await persistReaderPosition(reader);
    renderReader();
    void cachePromise;
  } catch (error) {
    await cachePromise;
    if (state.reader !== reader) return;
    reader.loading = false;
    reader.error = error?.message?.includes("offline") ? tr("offlineCacheMissing") : tr("pdfUnavailable");
    renderReader();
  }
}

async function renderPdfPage() {
  const reader = state.reader;
  const shell = document.querySelector("#pdf-page");
  if (!reader?.document || !shell) return;
  const version = ++reader.renderVersion;
  reader.renderTask?.cancel?.();
  try {
    const page = await reader.document.getPage(reader.page);
    if (version !== reader.renderVersion || !shell.isConnected) return;
    const canvas = shell.querySelector("canvas");
    const textLayerElement = shell.querySelector(".textLayer");
    const stageWidth = Math.max(260, document.querySelector("#page-stage")?.clientWidth || window.innerWidth - 48);
    const baseViewport = page.getViewport({ scale: 1, rotation: reader.rotation });
    const fit = Math.min((stageWidth - 32) / baseViewport.width, 2.5);
    const scale = Math.max(0.55, fit * reader.zoom);
    const viewport = page.getViewport({ scale, rotation: reader.rotation });
    const outputScale = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(viewport.width * outputScale);
    canvas.height = Math.floor(viewport.height * outputScale);
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;
    shell.style.width = `${viewport.width}px`;
    shell.style.height = `${viewport.height}px`;
    const canvasContext = canvas.getContext("2d", { alpha: false });
    const transform = outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : null;
    reader.renderTask = page.render({ canvasContext, viewport, transform, background: "#ffffff" });
    await reader.renderTask.promise;
    if (version !== reader.renderVersion) return;
    textLayerElement.replaceChildren();
    textLayerElement.style.width = `${viewport.width}px`;
    textLayerElement.style.height = `${viewport.height}px`;
    textLayerElement.style.setProperty("--scale-factor", String(viewport.scale));
    textLayerElement.style.setProperty("--user-unit", "1");
    const textContent = await page.getTextContent();
    const textLayer = new reader.pdfjs.TextLayer({ textContentSource: textContent, container: textLayerElement, viewport });
    await textLayer.render();
    shell.setAttribute("aria-label", `${reader.book.title}, ${tr("readingProgress", { page: reader.page, pages: reader.pageCount })}`);
    void prefetchNeighbors(reader);
  } catch (error) {
    if (error?.name === "RenderingCancelledException") return;
    if (version === reader.renderVersion) showToast(tr("pdfUnavailable"), "error");
  }
}

async function prefetchNeighbors(reader) {
  for (const pageNumber of [reader.page - 1, reader.page + 1]) {
    if (pageNumber < 1 || pageNumber > reader.pageCount || reader.prefetch.has(pageNumber)) continue;
    reader.prefetch.add(pageNumber);
    reader.document.getPage(pageNumber).catch(() => reader.prefetch.delete(pageNumber));
  }
}

function setReaderPage(page) {
  const reader = state.reader;
  if (!reader || page < 1 || page > reader.pageCount) return;
  reader.page = page;
  renderReader();
  void persistReaderPosition(reader);
}

function persistReaderPosition(reader = state.reader) {
  if (!reader) return Promise.resolve();
  const position = { bookId: reader.book.id, assetId: reader.asset.id, revision: reader.asset.revision, page: reader.page,
    title: reader.book.title, bookSnapshot: reader.book, zoom: reader.zoom, rotation: reader.rotation, updatedAt: Date.now() };
  state.lastPosition = position;
  return setPosition(position).catch(() => {});
}

function movePage(delta) {
  const reader = state.reader;
  if (!reader) return;
  setReaderPage(Math.min(reader.pageCount || reader.page + delta, Math.max(1, reader.page + delta)));
}

function changeZoom(delta) {
  const reader = state.reader;
  if (!reader) return;
  reader.zoom = Math.max(0.65, Math.min(3, Math.round((reader.zoom + delta) * 100) / 100));
  renderReader();
  void persistReaderPosition(reader);
}

function handleDialogSubmit(event) {
  const form = event.target.closest("form[data-form='report']");
  if (!form) return;
  event.preventDefault();
  submitReport(form);
}

function openReport(book, currentAsset = null) {
  if (!book?.assets?.length) return;
  const selected = currentAsset || book.assets[0];
  state.modal = { type: "report", book, asset: selected, sent: false, error: "" };
  const options = book.assets.map((asset) => `<option value="${escapeHTML(asset.id)}" data-revision="${escapeHTML(asset.revision)}" ${asset.id === selected.id ? "selected" : ""}>${escapeHTML(asset.label || asset.filename)}</option>`).join("");
  const form = `<form class="report-form" data-form="report"><p class="eyebrow">${escapeHTML(tr("report"))}</p><h2 id="modal-title">${escapeHTML(tr("reportTitle"))}</h2><p class="modal-description">${escapeHTML(book.title)}</p>
    ${state.modal.sent ? `<div class="report-success" role="status">${escapeHTML(tr("reportSent"))}</div>` : `<label for="report-asset">${escapeHTML(tr("partsLabel"))}</label><select id="report-asset" name="assetId" required>${options}</select>
    <input type="hidden" name="bookId" value="${escapeHTML(book.id)}"><label for="report-issue">${escapeHTML(tr("issue"))}</label><select id="report-issue" name="issue" required><option value="">${escapeHTML(tr("reportRequired"))}</option><option value="broken-file">${escapeHTML(tr("brokenFile"))}</option><option value="wrong-volume">${escapeHTML(tr("wrongVolume"))}</option><option value="missing-pages">${escapeHTML(tr("missingPages"))}</option></select>
    <label for="report-message">${escapeHTML(tr("detailsOptional"))}</label><textarea id="report-message" name="message" rows="4" maxlength="2000" placeholder="${escapeHTML(tr("reportPlaceholder"))}"></textarea>${state.modal.error ? `<p class="form-error" role="alert">${escapeHTML(state.modal.error)}</p>` : ""}
    <button class="primary-button submit-report" type="submit">${escapeHTML(tr("sendReport"))}</button>`}</form>`;
  app.insertAdjacentHTML("beforeend", modalShell(`<div class="modal-content report-content">${form}</div>`, "report-modal"));
  const dialog = document.querySelector("#app-modal");
  dialog.querySelector("[data-form='report']")?.addEventListener("submit", handleDialogSubmit);
  dialog.querySelector("#report-asset")?.addEventListener("change", (event) => {
    const option = event.target.selectedOptions[0];
    state.modal.asset = book.assets.find((asset) => asset.id === event.target.value);
    state.modal.revision = option.dataset.revision;
  });
  dialog.addEventListener("close", closeModal, { once: true });
  dialog.showModal();
}

async function submitReport(form) {
  const formData = new FormData(form);
  const asset = state.modal?.book.assets.find((item) => item.id === formData.get("assetId"));
  const payload = { bookId: formData.get("bookId"), assetId: asset?.id, revision: asset?.revision,
    issue: formData.get("issue"), message: formData.get("message") };
  const button = form.querySelector("[type='submit']");
  setBusy(button, true, tr("loading"));
  try {
    await requestJSON("/v1/book-reports", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    state.modal.sent = true;
    state.modal.error = "";
    closeModal();
    showToast(tr("reportSent"));
  } catch {
    state.modal.error = tr("reportFailed");
    setBusy(button, false);
    form.querySelector(".form-error")?.remove();
    form.insertAdjacentHTML("beforeend", `<p class="form-error" role="alert">${escapeHTML(state.modal.error)}</p>`);
    button.textContent = tr("retry");
  }
}

async function saveExport(book, asset) {
  if (!book || !asset) return;
  let pickerPromise = null;
  if (window.showSaveFilePicker) {
    try {
      pickerPromise = window.showSaveFilePicker({ suggestedName: asset.filename || `${book.title}.pdf`,
        types: [{ description: "PDF document", accept: { "application/pdf": [".pdf"] } }] });
    } catch { /* browsers can reject before showing the picker; use the normal download flow */ }
  }
  const blobPromise = cachedAsset(asset).then((value) => value || downloadAndCache({ ...asset, bookId: book.id }, relativeApi(asset.pdfPath)));
  try {
    if (pickerPromise) {
      const handle = await pickerPromise;
      const blob = await blobPromise;
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      showToast(tr("downloadReady"));
    } else {
      const blob = await blobPromise;
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = href;
      link.download = asset.filename || `${book.title}.pdf`;
      link.hidden = true;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(href), 30_000);
      showToast(tr("fileSaveFallback"));
    }
    await refreshOfflineIndex();
  } catch (error) {
    if (error?.name === "AbortError") {
      blobPromise.catch(() => {});
      showToast(tr("downloadCanceled"));
    } else {
      showToast(error?.message || tr("errorNetwork"), "error");
    }
  }
}

async function loadLastPosition() {
  const positions = await listPositions().catch(() => []);
  state.lastPosition = positions.sort((a, b) => b.updatedAt - a.updatedAt)[0] || null;
  if (!state.lastPosition?.bookSnapshot) return;
  const existing = (await listBooks().catch(() => [])).find((book) => book.id === state.lastPosition.bookId);
  if (!existing) await saveBooks([state.lastPosition.bookSnapshot]).catch(() => {});
  if (!state.books.length) state.books = await listBooks().catch(() => []);
}

async function loadPreferences() {
  const localAppearance = (() => { try { return localStorage.getItem("appamada.appearance"); } catch { return null; } })();
  const localLanguage = (() => { try { return localStorage.getItem("appamada.language"); } catch { return null; } })();
  state.appearancePreference = await getSetting("appearance").catch(() => null) || localAppearance || "system";
  state.languagePreference = await getSetting("language").catch(() => null) || localLanguage || "system";
  applyPreferences();
}

function syncNavigation() {
  window.addEventListener("popstate", () => {
    if (!location.hash.startsWith("#reader/")) {
      state.reader?.loadingTask?.destroy?.();
      state.reader = null;
      state.screen = "books";
      state.restoreScroll = state.listScroll ?? Number(sessionStorage.getItem("appamada.list-scroll") || 0);
      renderBooks();
    }
  });
  window.addEventListener("online", () => { setOnlineStatus(); if (state.screen === "books" && !state.books.length) loadInitialCatalog(); });
  window.addEventListener("offline", setOnlineStatus);
  window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (state.appearancePreference === "system") { applyPreferences(); if (state.screen === "reader") renderReader(); else renderBooks(); }
  });
  window.addEventListener("languagechange", () => {
    if (state.languagePreference === "system") { applyPreferences(); if (state.screen === "reader") renderReader(); else renderBooks(); }
  });
  window.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k" && state.screen === "books") {
      event.preventDefault(); document.querySelector("#book-search")?.focus();
    }
    if (state.screen === "reader" && !event.altKey && !event.metaKey && !event.ctrlKey && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) {
      if (event.key === "ArrowRight" || event.key === "PageDown") movePage(1);
      if (event.key === "ArrowLeft" || event.key === "PageUp") movePage(-1);
      if (event.key === "+" || event.key === "=") changeZoom(0.15);
      if (event.key === "-") changeZoom(-0.15);
    }
  });
}

async function registerServiceWorker() {
  if (!("serviceWorker" in navigator) || location.protocol === "file:") return;
  try {
    const workerUrl = new URL(`${import.meta.env.BASE_URL}sw.js`, location.href);
    await navigator.serviceWorker.register(workerUrl, { scope: new URL(import.meta.env.BASE_URL, location.href).pathname });
  } catch { /* private browsing may disable service workers; IndexedDB and Cache Storage still work */ }
}

async function bootstrap() {
  syncNavigation();
  const directReader = location.hash.match(/^#reader\/([^/]+)\/([^/]+)$/);
  history.replaceState({ appamadaBooks: true }, "", `${location.pathname}${location.search}`);
  await loadPreferences();
  renderBooks();
  void registerServiceWorker();
  void recoverOrphans();
  await Promise.all([loadLastPosition(), refreshOfflineIndex()]);
  if (directReader || state.lastPosition && location.hash.startsWith("#reader/")) {
    const bookId = directReader ? decodeURIComponent(directReader[1]) : state.lastPosition.bookId;
    const assetId = directReader ? decodeURIComponent(directReader[2]) : state.lastPosition.assetId;
    const book = await ensureBook(bookId);
    const asset = findAsset(book, assetId, state.lastPosition?.revision);
    if (book && asset) openReader(book, asset, state.lastPosition?.bookId === bookId ? state.lastPosition : null);
  }
  if (navigator.onLine) await loadInitialCatalog();
  else {
    state.books = await allStoredBooks().catch(() => []);
    renderBookResults();
  }
}

bootstrap();
