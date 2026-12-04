# Book list and reader

The first screen is titled Books. Each row starts with the full book title, followed by author and language when known. Place View and Download beside the record on wide screens and below the metadata on narrow screens. Let long Myanmar titles wrap. Give repeated actions accessible names that include the title. Preserve the scroll position on return.

For a multi-part book, show the part labels before the reader chooses a file. Inside the reader, give the page most of the window. Keep back, current page, zoom and Download reachable by keyboard and assistive technology. Present loading, retry and offline availability beside the affected book or page.

Review three actual states on a narrow phone and a desktop window: a long-title list, a scanned page at increased zoom, and an offline list with one cached book. Use the same interaction labels in all three clients.

## Shared visual language

Let the title and first lines of text carry each screen. Align search, section headings, book titles and metadata to one leading edge. Keep more space between sections than between a title and its author. Use a single scrolling list, a subtle divider between rows and generous outer margins. Group Continue reading with its book and saved page. In the reader, keep the toolbar compact and let the document occupy the remaining space.

Use black, white and neutral grays in both themes. Reserve a solid inverse fill for the primary action or selected state. Use an icon plus a label for errors and availability. Keep focus visible with a contrasting outline and preserve user-selected high-contrast colors. Follow the platform's back, sheet and scrolling behavior. Honor reduced motion when opening the reader or returning to the book list.

## Typography and scaling

Use a familiar system sans serif. At the default size, set book titles close to body size with medium or semibold weight, author and language one step smaller, and section headings one step larger. Use regular weight for controls and prose. The sizes below are Appamāda starting values. The reference screenshots show relative emphasis and spacing only.

| Surface | Native controls and text |
| --- | --- |
| iOS and iPadOS | SwiftUI navigation, searchable lists, toolbars and sheets. Use system body for titles and controls (about 17 pt at default), subheadline for metadata and title3 for section headings. Use semantic styles through all Dynamic Type categories. |
| Android | Compose Material 3 search, list rows, top app bar and back navigation. Use the system sans family, bodyLarge (16 sp), bodyMedium (14 sp) and titleLarge (22 sp). Honor system font scaling and allow rows to grow. |
| Web | Use semantic headings, search input, links and buttons, native keyboard focus and browser history. Use system-ui with a Myanmar-capable sans fallback, 1rem body, 0.875rem metadata and 1.25rem headings relative to the user's browser default. |

Let long Burmese titles wrap and allow room above and below stacked marks. At large text sizes, move actions below the title and let toolbar items use an accessible menu where needed. Test English and Burmese at the largest iOS Dynamic Type category, Android 200% font scale and web 200% zoom. Verify search, View, Download and page entry remain reachable. Scale reader controls with interface text and keep document zoom independently adjustable.

## Visual references

ChatGPT's iOS schedule sheet uses regular-weight labels, lighter values aligned at the trailing edge, thin outlines and one dark confirmation button. Use that hierarchy for Appearance and Language. [ChatGPT schedule sheet on Mobbin](https://mobbin.com/screens/f8dba169-7c1c-44d4-b6b5-6d4e6a8e27b1?utm_source=chatgpt&utm_medium=ai-assistant&utm_source_platform=mcp)

The stoic. iOS practices library is a structural reference for Books. Its list aligns titles in one column, with narrow separators and trailing actions. Give Appamāda book rows the same alignment and enough height for a wrapped title. [stoic. practices library on Mobbin](https://mobbin.com/screens/3edc30b5-7ef5-437f-b44c-821e908d9413?utm_source=chatgpt&utm_medium=ai-assistant&utm_source_platform=mcp)
