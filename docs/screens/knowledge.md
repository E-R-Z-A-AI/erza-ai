# Knowledge

Search a project's own documents: notes, tables, Word, Excel, PowerPoint and PDF files. Each answer names its file and where in it. With an OCR or transcription service, scans, photos and recordings become searchable too.

![Knowledge search results from a project's documents](../assets/knowledge.webp)

## Tabs

- **Search**: find passages.
- **Ask documents**: ask a question and get an answer that cites the documents.
- **Map**: what the project is made of and how its parts and files connect.
- **Harness files**: the knowledge files of a software project with the kit.

## Common tasks

### Search

Type words in **Words from the documents, in Arabic or English** and press **Search**. The first search reads the documents; later ones are fast.

Arabic and English are searched separately, with Arabic spelling variants counted as the same (hamza forms, alef forms, taa marbuta, diacritics, tatweel, Arabic digits, and the article "ال"). **Search by meaning crosses languages**: once an embeddings service is set up on [Models](models.md), an English question finds Arabic passages and the other way round. Words under three letters match only as whole words.

A question that names something exactly (a path, a file name, a quoted phrase) that one file fully holds takes the fast path and says **Direct match on a name, path or exact phrase**.

### Ask documents

Open **Ask documents** to ask a question of the project's documents and get an answer that names where it came from.

1. Press **Read the documents** once. Until then the page says to read them first, and **Answer** and **Passages only** are off. After that, only files that changed, or that failed last time, are read again. Press **Read again** after changing files. The page refreshes while it reads.
2. Type the question in **Ask about your documents, in Arabic or English** and press **Answer**. The chat model writes an answer from the best passages and marks each statement with [n]. Each [n] is a passage listed below it, with its file and its page or section. **Passages only** shows the passages and writes no answer.

What is read: PDF and Office files go through Docling, which keeps pages and headings. Markdown and text are read directly. A software project reads only PDF, Word, PowerPoint and Excel files. A general project also reads HTML, Markdown, text and images. For an Arabic PDF, ERZA checks each page against the PDF's own text layer (`pdftotext`) and uses it where Docling's reading broke.

Search combines your words with meaning (bge-m3 in Ollama). A cross-encoder that re-orders the results is off unless you turn it on in Settings. Files that cannot be read are listed under **document(s) left out**, with the reason. Answers need a chat model, set on [Models](models.md). The document settings are in [Configuration](../configuration.md).

### Choose how to search

Under **How to search**:

- **Best matches** (default): files ranked by your words, and by meaning when embeddings are set up.
- **Matches and their neighbours**: the same, then the files they import or link to, and the files that import or link to them.

The choice is saved on the project, and agents use it too through the `knowledge_search` tool. Why Best matches is the default: [context benchmark](../context-benchmark.md).

### Send results to a chat

Press **Add to chat** on the results you want, then **Start a chat with N files**. The file paths are listed in the first message; nothing is pasted.

### Explore the map

Open **Map**. It answers four questions, always with a picture and the same thing as text beside it (on a phone the text comes first and the picture below it).

- **What is this project made of?** The first view shows the project's parts: its folders, grouped at a depth chosen from the folder tree itself (a folder holding only one folder is skipped, the largest parts are split while the view stays readable). Each block is sized by how many files it holds and names them; a thin bar at its foot shows the kinds of file inside. Parts that share a first folder sit together under its name. The strongest connections between parts are drawn as lines, thicker for more connections, each with its count. Point at a part, or at its row in the list, to see all of its connections.
- **What is in this part?** Click a part, or its row, to open it in place: its own sub-parts and files. The path above the picture leads back, and **Esc** goes back one step.
- **What is connected to this file?** Click a file. The picture shows the file in the middle, what uses or mentions it on one side and what it uses or mentions on the other; files similar in meaning and files that have the same names in them go where there is room. Every row says why it is there. The list beside it holds the same, grouped. **Ask about this** lists the file in a new chat's first message, **Open** shows its contents, **Find its passages** searches for it.
- **What would changing this touch?** With a file picked, choose **If this changes**: the files that use or mention it directly, then the files that use those, counted and listed.
- **How do I get from this file to that one?** With a file picked, choose **Path to…** and name the other file: the fewest steps between them are listed, each saying which way it runs (uses, is used by, mentions, similar in meaning, has the same names in it).

Under the list of the whole project, **Groups that cross parts** names the groups of files that link to each other more than to the rest although their folders put them in different parts, with the parts each one spans.

Type in **Find a file or folder by name or path** to light up the parts holding matches; choose a match (arrow keys and Enter work) to go to it.

The legend under the picture is also its filter: press a kind of file or a kind of connection to hide or show it, in the picture and the list alike. Kinds of connection, in plain words:

| Word | Meaning |
|---|---|
| Uses / Is used by | One file's code uses the other, read from the code without running it. |
| Mentions / Is mentioned by | One file links to the other or names its path. |
| Similar in meaning | Their passages say similar things; needs an embeddings service on [Models](models.md). |
| Has the same name in it | Both hold the same rare name, e-mail, tag, date or amount, found by pattern. |

Zoom with the **+** and **−** buttons, or with **Ctrl** and the scroll wheel, or a pinch; drag to move when zoomed; **Fit the picture** returns to the whole view; **Reset** returns to the whole project with every kind shown. The same project always gives the same picture. The map is built from the index alone; no model is asked.

### See the project's shape

**Parts** and **Shape**, above the map, switch between two ways of drawing the same project. Parts follows the folders; Shape places files in space by their links, in groups found from the links alone, so it shows what the folders do not: which files belong together, which ones most others depend on, and which ones join otherwise separate groups. It is a second view, not a replacement: everything in it is also in its list.

- It opens on the groups: one sphere per group, sized by its files, named, and joined by lines with the count of links between them. Click a group, or its row in the list, to open it in place and see its files; click it again to close it.
- Click a file, in the picture, the list or the search, and the camera moves to it; the files within one, two or three steps (**Light up**) stay lit and the rest fades. The panel beside it is the same file detail as in Parts, with every connection and why.
- The list beside the picture names the groups (how many files, how many parts they span, their hubs), the **hubs** (the files most others use or mention) and the **bridges** (the files most ways between other files pass through), and says how each is worked out. Moving through it with the keyboard turns the camera to each row.
- **Find a path** asks for two files, clicked one after the other, and shows the fewest steps between them, in the picture and as a list. **Path to…** in a file's panel does the same from the keyboard.
- **Colour by** group, folder or kind of file; colour is never the only sign, every group and file is named in the list. **Set hubs aside** leaves the most used files out, so what else connects shows. **Hide files with no links** leaves out the files nothing connects to.
- Uses and mentions are drawn when it opens; similar meaning and shared names are switched on from the legend. Labels show only for the groups, the top hubs, and the files pointed at, picked, on a path or found; they never overlap.

Drag to turn the picture, Shift-drag (or the right button) to move it, scroll to zoom once the picture has focus (click it first; **Ctrl** and the scroll wheel always zoom), and pinch on a touch screen. The arrow keys turn it, Shift with the arrows moves it, **+** and **−** zoom, **F** or **Fit** brings everything back into view, **Reset** returns to the groups with every setting as it opened, and **Esc** steps back. Nothing moves by itself: there is no spinning and no simulation in the browser. The places are worked out once, on the bridge, from the index, so the same index always gives the same picture, and one added file moves the others only slightly. On a phone the list comes first and the picture below it.

### Read scans, PDFs and recordings

Digital PDFs are read directly (up to 300 pages). A scanned PDF has no text; it needs an OCR service that accepts `application/pdf`, or it is listed as not searchable. Images (PNG, JPEG, WebP, TIFF) need an OCR service; audio and video (MP3, WAV, M4A, OGG, FLAC, WebM, MP4, MOV) need a transcription service. Without them, the status says **Images, PDFs and recordings not read**.

### Re-read the folder

Press **Re-read the folder** after big changes on disk.

## What the states mean

| Word | Meaning |
|---|---|
| Not indexed yet | The first search reads the documents. |
| N files indexed | When the folder was last checked. |
| Search by meaning off, on, N% ready | Whether embeddings are set up, and how much is embedded. |
| Search by meaning paused | The embeddings service failed; word search keeps working. |
| Still reading this project by meaning | A search found little while passages are still being embedded (N of M done); try again in a moment. `erza knowledge search` prints the same line. |
| N not searchable | Files that could not be read; open the details for why. |
| Large folder | Only part of the folder was read. |
| Matched by meaning | Found by meaning, not by your words. |
| Weaker lead | Found by meaning alone, with lower similarity. |
| Still reading by meaning: N% (map) | Uses, mentions and shared names are complete; links by similar meaning fill in as reading finishes. |
| No connections found between these files (map) | Nothing uses, mentions or shares a rare name with another file, which is common in a folder of notes; the picture then shows how the folders divide the files, and similar meaning once embeddings are set up. |
| N references in code matched no indexed file (map) | Imports of project files that point at a moved, generated or unindexed file; they are not drawn. |
| Groups only, until you open one (Shape) | The project has more files than Shape places at once; each group's files are placed when it is opened. |
| Laid out by meaning (Shape) | No file uses or mentions another, so files are placed and linked by similar meaning and shared names, and those kinds are drawn from the start. |
| No links to give the project a shape (Shape) | Nothing connects the files, so Shape has nothing to place them by; Parts shows how the folders divide them. |
| Shape is not offered here (map) | This browser does not offer WebGL2, or has turned it off; the map stays on Parts, which also lists the groups that cross parts. |
| Showing the N most connected of M own files (map) | A folder holds more files directly than the map draws at once; search finds any of the rest. |

Setting names behind this page, for `.env` and the [Settings reference](../configuration.md): `ACC_DOCUMENTS`, `ACC_DOCUMENTS_RERANK`, `ACC_KNOWLEDGE_MAP_GRAPH_NODES`, `ACC_KNOWLEDGE_MAP_NODES`.
