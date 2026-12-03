import type { CatalogRelease } from "../types";

export const fixture: CatalogRelease = {
  schemaVersion: 1,
  releaseId: "appamada-first-selection",
  sections: [
    { id: "audio-en", title: "Audio in English", type: "catalog", language: "en", href: "https://www.dhammadownload.com/AudioInEnglish.htm", sortKey: 10 },
    { id: "audio-my", title: "Audio in Myanmar", type: "catalog", language: "my", href: "https://www.dhammadownload.com/AudioInMyanmar.htm", sortKey: 20 },
    { id: "video-en", title: "Video in English", type: "catalog", language: "en", href: "https://www.dhammadownload.com/VideoInEnglish.htm", sortKey: 30 },
    { id: "video-my", title: "Video in Myanmar", type: "catalog", language: "my", href: "https://www.dhammadownload.com/VideoInMyanmar.htm", sortKey: 40 },
    { id: "ebook-en", title: "eBooks in English", type: "catalog", language: "en", href: "https://www.dhammadownload.com/eBook-English.htm", sortKey: 50 },
    { id: "ebook-my", title: "eBooks in Myanmar", type: "catalog", language: "my", href: "https://www.dhammadownload.com/eBookInmyanmar.htm", sortKey: 60 },
    { id: "abhidhamma-en", title: "Abhidhamma in English", type: "catalog", language: "en", href: "https://www.dhammadownload.com/AbhidhammaInEnglish.htm", sortKey: 70 },
    { id: "abhidhamma-my", title: "Abhidhamma in Myanmar", type: "catalog", language: "my", href: "https://www.dhammadownload.com/AbhidhammaInmyanmar.htm", sortKey: 80 },
    { id: "news", title: "News & events", type: "catalog", language: "both", href: "https://www.dhammadownload.com/News.htm", sortKey: 90 },
    { id: "courses", title: "Courses", type: "external", language: "both", href: "https://www.dhammadownload.com/English-for-Dhamma-Teaching.htm", sortKey: 100 },
    { id: "live", title: "Live webcast", type: "external", language: "both", href: "https://www.dhammadownload.com/", sortKey: 110 },
    { id: "useful-links", title: "Useful links", type: "external", language: "both", href: "https://www.dhammadownload.com/UsefulLink.htm", sortKey: 120 },
  ],
  teachers: [
    { id: "pa-auk-tawya-sayadaw", name: "Pa-Auk Tawya Sayadaw", alternateNames: ["Pa-Auk Sayadaw", "Pa Auk Tawya Sayadaw"], sourceUrl: "https://www.dhammadownload.com/eBook-English.htm", itemIds: ["knowing-and-seeing"] },
    { id: "dr-mehm-tin-mon", name: "Dr. Mehm Tin Mon", alternateNames: ["Mehm Tin Mon"], sourceUrl: "https://www.dhammadownload.com/eBook-English.htm", itemIds: ["essence-buddha-abhidhamma"] },
    { id: "sayadaw-nandamala", name: "Sayadaw Nandamāla", alternateNames: ["Sayadaw Nandamalavivamsa", "Dr. Nandamala Bhivamsa"], sourceUrl: "https://www.dhammadownload.com/Sayadaw-Nandamalavivamsa-wma-english.htm", itemIds: ["abhidhamma-daily-life-01"] },
    { id: "sayadaw-u-nyanissara", name: "Sayadaw U Nyanissara", alternateNames: ["U Nyanissara", "Sitagu Sayadaw"], sourceUrl: "https://www.dhammadownload.com/sayadaw-unyanissara-mp3-myanmar.htm", itemIds: ["nyanissara-talk-0001"] },
  ],
  collections: [
    { id: "abhidhamma-daily-life", title: "Abhidhamma in Daily Life", teacherIds: ["sayadaw-nandamala"], itemIds: ["abhidhamma-daily-life-01"], sourceUrl: "https://www.dhammadownload.com/Sayadaw-Nandamalavivamsa-wma-english.htm", language: "en", format: "talk" },
  ],
  items: [
    { id: "knowing-and-seeing", title: "Knowing and Seeing", subtitle: "A concise introduction to the practice of insight meditation", teacherIds: ["pa-auk-tawya-sayadaw"], language: "en", format: "book", topics: ["Meditation", "Abhidhamma"], sourcePage: "https://www.dhammadownload.com/eBook-English.htm", assetIds: ["knowing-and-seeing-pdf"], publishedLabel: "Revised edition", cover: "leaf", featured: true },
    { id: "essence-buddha-abhidhamma", title: "The Essence of Buddha Abhidhamma", subtitle: "An introduction to the essential teachings of Abhidhamma", teacherIds: ["dr-mehm-tin-mon"], language: "en", format: "book", topics: ["Abhidhamma", "Study"], sourcePage: "https://www.dhammadownload.com/eBook-English.htm", assetIds: ["essence-buddha-abhidhamma-pdf"], cover: "linework" },
    { id: "abhidhamma-daily-life-01", title: "Abhidhamma in Daily Life — Lecture 01", originalTitle: "Abhidhamma in Daily Life Lecture 01", teacherIds: ["sayadaw-nandamala"], collectionId: "abhidhamma-daily-life", language: "en", format: "talk", topics: ["Abhidhamma", "Talks"], sourcePage: "https://www.dhammadownload.com/Sayadaw-Nandamalavivamsa-wma-english.htm", assetIds: ["nandamala-daily-life-01-wma"], publishedLabel: "WMA audio · original source", cover: "night" },
    { id: "nyanissara-talk-0001", title: "၀၀၀၁။ ဗဟုဒီတရသုတ္တန် (၁)", originalTitle: "၀၀၀၁။ ဗဟုဒီတရသုတ္တန်(၁) (၃၁-၁၂-၁၉၇၆)", subtitle: "A Burmese Dhamma talk by Sayadaw U Nyanissara", teacherIds: ["sayadaw-u-nyanissara"], language: "my", format: "talk", topics: ["Sutta", "Dhamma talk"], sourcePage: "https://www.dhammadownload.com/sayadaw-unyanissara-mp3-myanmar.htm", assetIds: ["nyanissara-talk-0001-mp3"], publishedLabel: "MP3 audio · 1976", cover: "sand" },
  ],
  assets: [
    { id: "knowing-and-seeing-pdf", itemId: "knowing-and-seeing", kind: "pdf", originalUrl: "https://dhammadownload.com/Audio-Library/Pa-Auk/PDF/knowing_and_seeing_rev_ed.pdf", activeUrl: "https://dhammadownload.com/Audio-Library/Pa-Auk/PDF/knowing_and_seeing_rev_ed.pdf", revision: "revised-edition", sourcePage: "https://www.dhammadownload.com/eBook-English.htm", capabilities: { playback: "source-only", readableBytes: "unverified", resumable: "unverified" }, mediaType: "application/pdf" },
    { id: "essence-buddha-abhidhamma-pdf", itemId: "essence-buddha-abhidhamma", kind: "pdf", originalUrl: "https://dhammadownload.com/File-Library/DrMehmTinMon/DrMehmTinMon-The-Essence-of-Buddha-Abhidhamma.pdf", activeUrl: "https://dhammadownload.com/File-Library/DrMehmTinMon/DrMehmTinMon-The-Essence-of-Buddha-Abhidhamma.pdf", revision: "source-edition", sourcePage: "https://www.dhammadownload.com/eBook-English.htm", capabilities: { playback: "source-only", readableBytes: "unverified", resumable: "unverified" }, mediaType: "application/pdf" },
    { id: "nandamala-daily-life-01-wma", itemId: "abhidhamma-daily-life-01", kind: "audio", originalUrl: "https://dhammadownload.com/Audio-Library/Sayadaw%20Nandamalavivamsa/Eng/001%20SayadawNandamalavivamsa%20AbhidhammaInDailyLifeLecture01.wma", activeUrl: "https://dhammadownload.com/Audio-Library/Sayadaw%20Nandamalavivamsa/Eng/001%20SayadawNandamalavivamsa%20AbhidhammaInDailyLifeLecture01.wma", revision: "source-asset", sourcePage: "https://www.dhammadownload.com/Sayadaw-Nandamalavivamsa-wma-english.htm", capabilities: { playback: "source-only", readableBytes: "unverified", resumable: "unverified" }, mediaType: "audio/x-ms-wma" },
    { id: "nyanissara-talk-0001-mp3", itemId: "nyanissara-talk-0001", kind: "audio", originalUrl: "https://dhammadownload.com/MP3Library/UNyanissara/MP3Ver2/0001-UNyanissara-MP3V2.mp3", activeUrl: "https://dhammadownload.com/MP3Library/UNyanissara/MP3Ver2/0001-UNyanissara-MP3V2.mp3", revision: "source-asset", sourcePage: "https://www.dhammadownload.com/sayadaw-unyanissara-mp3-myanmar.htm", capabilities: { playback: "unverified", readableBytes: "unverified", resumable: "unverified" }, mediaType: "audio/mpeg" },
  ],
};
