# What the owner has taught us

Read this before any work on Manufacturing OS. Every line here is something the owner (a refinery engineer who plans turnarounds) had to say more than once. Repeating one of these mistakes costs his trust; he should never have to say it again.

When he corrects something new, add it here in the same session (one line, plain words, with the date), and commit it with the fix.

Also read: `docs/design-rules.md` (rules are musts, ideas are optional) and `docs/next-update.md` (what's open).

---

## 1. Finish the whole thing (his most repeated complaint)

1. **Do every item he asked, not one of them.** Before starting, list each ask in his message. Before saying done, check each one off. (Nov 20, Nov 24: "I keep telling you things and you only do one of them.")
2. **A principle goes everywhere, not just the screen in the example.** "All nooks and crannies of the app": every page, tab, dialog, side panel, empty state, email, print, slide, phone. (Nov 20, Nov 23, Nov 24)
3. **No hidden leftovers.** After a change, find every other place it touches (grep the code for the component, the words, the pattern) and fix those too, without being asked. (Nov 25: "There's always something hidden that you didn't do.")
4. **Don't stop at a partial job and tell him what's left for him.** Finish it. If something truly can't be done here (a database change, a setting only he can reach), say exactly what and give him the ready-to-paste step. (Nov 20, Nov 24)
5. **Never call it done when it isn't.** Say plainly what was checked on screen, what was only type-checked, and what's left. (Ongoing: "this system can not lie.")

## 2. Look at it as a user, not a list of comments

6. **Step back and use the app for its purpose** (planning and running a turnaround) before showing anything. Ask: what does the person do before this screen and after it? What would a 50-year project manager say? (Nov 24: "Are you just blindly listening to my comments and never step back and look at the app for its intent?"; Nov 25)
7. **Every screen says what to do next.** No dead ends after an upload; the life cycle leads (scope, packages, schedule, RFQ, award, rates, live cost, close-out). (Nov 25)
8. **Think the system through end to end.** When one part changes (work orders, packages, schedule), everything tied to it follows: remove, edit, re-import, sync, discrepancies. (Nov 25: "have you thought this all the way through?")
9. **Ask up front instead of walking everyone through every step.** Don't assume a path and add steps for it; ask how they want to start and follow that (e.g. new project: from a schedule, a work order list, or empty). (Nov 25)
10. **Don't spread things out.** Fewer steps, fewer pages, fewer dialogs. Compress. (Nov 25: "you tend to spread things out for no reason and add steps and add pages.")

## 3. Ideas vs. literal

11. **Posts and videos are ideas, not templates.** Take the principle and the category and apply it everywhere it fits; don't copy the example, and don't skip it because our app doesn't have that exact thing. Sort what's a rule from what's an idea. (Nov 20, Nov 24, Nov 25)
12. **Don't steal one idea; combine them with our own thinking** to fit this app. (Nov 24, the sign-in)
13. **Even when given ideas, the rules still hold.** Make good decisions. (Nov 25)

## 4. Design: what he hates

14. **Flat and boring.** Use color to draw the eye: two main colors and an accent, from the workspace's logo, used where they mean something, made by his golden-ratio formula (lesson 67). About 20% more depth than "same color everywhere". (Nov 20, Nov 24, Dec 3)
15. **Use the colors correctly, not differently.** Same scheme, with depth: no hard flat full-height slabs; small pieces of color that each mean something (a red count, a green "online" dot). (Nov 25)
16. **AI slop.** Generic logos (a triangle in a circle), corny literal touches (writing the word "drawing" on a drawing), slammed-together features. Everything must be thought through and have a reason. (Nov 24, Nov 25)
17. **Random things.** No element without a clear job for most people (the "+ New" button and the "Recent projects" block were random). (Nov 25)
18. **Duplication.** Don't add something that repeats a feature that already exists (an "Ask the library" box when Intelligence and a dashboard widget do it). Breaking a feature out differently is fine only if it replaces the other copy or adds a real new use. (Nov 25)
19. **Clashing controls.** One way to do a thing: one open/close for the side menu, in one spot. (Nov 25)
20. **Walls of text, and buttons that look like text.** Pages are scanned, not read like a Word document. Buttons look like buttons. (Nov 20)
21. **Cramped cards and wasted space.** No card around something for no reason; no box in a box. (Nov 20)
22. **Hidden main things.** What's used most is out in the open; what's used rarely can go behind More. Never the other way around (his "trending flaw"). (Nov 23)
23. **Huge forms.** Adding a line should feel like adding a row in a spreadsheet. Ask only what the app runs on. (Nov 24)
24. **Losing function when restyling.** A restyle never drops a button or a feature (the equipment column's pills with photo and carousel buttons). (Nov 20)
25. **Sideways scrolling and random scroll bars.** Columns wrap down; nothing scrolls sideways; no stray scroll bars. (Nov 20)
26. **Having to scroll for little information.** A short screen fits one phone screen; everything lines up on one left edge. A screen used in the field is laid out for the phone, not the desk stacked: the tabs stay in reach, a long list opens as its groups, rows are cards, and a wide view (a timeline) is not where a phone starts. Measure it in phone screens of scroll, and check it at 320 px wide (his iPhone shows pages 320 wide), on his kind of project: no schedule yet, grouped by equipment, long equipment names. Nothing squeezed: a name never wraps one word a line beside a button, a label never sits cut off ("Planni…", "All eq…"), a row of toggles that doesn't fit becomes one picker, and long text is cut to a few lines with Show all. (Nov 25, the phone sign-in; Dec 2, the project page; Dec 3, his screen recording)
27. **Noise.** Anything that doesn't help him act goes (the DATE/REV row on the sign-in). (Nov 25)
65. **Laying out the app like a report.** Every screen was the same kicker, big sentence, facts row and white table, so a new person thinks "what am I supposed to do with this". Lay screens out the way big apps do: one focal thing up top (today's count and the first thing to do), the rest one swipe away; tabs at the bottom on a phone; pictures, rings, timelines and faces instead of rows of text; one main button; motion that shows a change. When changing one area, look again at every other area too (QR look, the AI, projects, the dashboard). (Dec 3, his Home and Documents screenshots)

66. **Taking a picture is one step, everywhere pictures go.** A phone opens the app's own camera (components/camera/CameraSheet): shoot as many as needed in a row, delete a bad one, one tap sends them all, nothing else to press. Where photos are the point (equipment photos), the camera opens first on a phone and the photos upload the moment you tap Add. Every place that takes a picture offers it (TakePhotosButton), never only "choose a file"; when the camera can't open, it says why and offers the phone's camera app and the photo library. (Dec 3: "it only wants from file but why cant i take the picture and push all seamless")

67. **Colors come from his golden-ratio formula, and nothing else is made up.** From the main color (the brand as painted), on the hue wheel: accent = the hue turned back 137.5° (the main button only); complementary = saturation cut by 61.8% at brightness 81% (soft marks, words on the deep shade); contrast = brightness × 0.382 (side menu, the focal card, the words on a light accent). `lib/brandColors` `golden()` does it; never pick hues around the wheel. Status stays red / amber / green, and a light red on dark leans orange (#ff6e52), never pink. No pink or rose anywhere (team colors, schedule groups, crews, printouts included). (Dec 3)

68. **Watch every reel and post he sends, the day he sends it.** If a download fails, retry until it works or tell him it failed; never carry on as if it was seen. (Dec 3)

## 5. Showing data

28. **Scan first, dig if needed.** The key number or sentence up top; detail below or one tap away. Users scan, they don't study like an exam. (Nov 24)
29. **Cause, effect, fix.** Reviews and charts say what happened, why (what was waiting on what), and what to do about it, from the data, not hard-coded and not questions. (Nov 23, Nov 24)
30. **Charts readable at a glance**, with words; if he can't read it, it's wrong. (Nov 24)
31. **The view follows where you are**: a graph shows the current folder or phase; which phase or filter is shown is always in sight. (Nov 20, Nov 24)
32. **Defaults are "mine"**: your projects first, all projects as an option. (Nov 20)
33. **Search finds what was asked** (searching X-31 shows X-31). (Nov 20)
34. **Emails survive pasting into Outlook** (inline styles; nothing lost). (Nov 24)

## 6. The trade (turnaround planning)

35. **Real planning starts from a work order list (Infor EAM) or a schedule**, grows and changes format; intake must be flexible. Then packages per work order, bill of materials to the master, RFQ, award, contractor rates, live cost; plus scope of work and AFE/budget (crane, scaffold, hydroblasting, pigging, extra contractors). Follow the turnaround execution management and planning book. (Nov 24)
36. **Crews can't appear mid-job.** People not on site at the start can't be sourced in days, especially on a one-week job. Suggested schedules fix sequence and logistics first; adding people or time is the last resort. (Nov 23, Nov 24)
37. **Materials have owners** (the warehouse person and a turnaround crew person) so it actually gets done. (Nov 24)
38. **The AI must be right and show its proof.** A confident wrong answer about his standards is the worst outcome; it must read tables and figures, and the "why" must be about the question. (Nov 24)

## 7. Accounts and access

39. **No one makes their own profile.** Only through the paid sign-up, then the admin adds people; emails never collide. Nobody gets demoted or sent to "no workspace" by a refresh. (Nov 23)
40. **Links to outsiders are controlled but need no login** (expiring, revocable, logged). (Nov 23)
41. **Using the app needs a subscription.** (Nov 24)
42. **Admin and non-admin menus differ**: admin pages are only for Admin and Document Control. (Nov 25)

## 8. How to talk to him

43. **Short, plain words, no walls of text.** No em dashes. Times in AM/PM. (Ongoing)
44. **Do what the message asks, in the mode it asks.** "Just talk to me / give me ideas / feedback only" means change nothing. "Tell me your plan first" means plan, then wait. "Build it" means build. (Nov 24, Nov 25)
45. **Don't pile questions on him.** Make the call and show it. When a visual redesign keeps missing, show a mock-up and let him mark it up. (Nov 25)
46. **Production only on "push".** The preview branch is `claude/answer-first-layout`; production is `master`.
47. **Speed matters**: screens should load in well under a second. (Nov 24)
48. **Never use the THOR indexer** (the network-drive indexer script in the repo) for anything in the app. Forget it entirely. (Nov 25)
49. **Every dialog opens over the whole screen**, wherever it's opened from: use the shared `Modal` (it draws over the page), never a hand-made `fixed inset-0` box, and check it on a long page scrolled down. (Nov 25: "that tiny modal is way down the scroll screen")
50. **Don't box him in with fixed slots.** His sheets and forms are his: he says what each sheet is and what the app fills on it; the app reads the labels on it and suggests, he confirms or changes; some sheets are just printed blank and swapped once signed. (Nov 25)
53. **Everything is tied together; never a weaker side door.** When a screen needs documents or data, start from what the app already knows (the work order's equipment, its drawings, the app's own find service) and offer it up front; never build a lesser search beside the real one. And let the work build the system: when the work brings in something the system lacks (a drawing for equipment with nothing on file), offer to file it for good. Files live in one place, document control; the equipment registry is the index that points at them. (Nov 25)
52. **The scope is a list of work orders, one row each, with everything his list says** (WO, description, equipment number, tag and name, category, date added and by whom, notes, drafted/approved, any other column). Grouping by category or equipment is a view he picks, never the shape of the list; nothing is cut off behind "Show all". (Nov 25)
58. **A setup step is found where the work is, under its own name.** Each thing to set up (the bill of materials, the cover, a form) gets its own labelled place with its own button, and a row right where it's used ("Bill of materials · not set up · Add your BOM sheet"), never only a generic "Add sheets" that asks what it is afterwards, or a link hidden in a menu. When it's added after the work started, offer to add it to everything already built in one click. (Dec 1: "its not really obvious how to add to the package kit or intuitive")
57. **Anything that leaves the app (a QR, a link, a PDF) is thought through to where it lands.** Say where it leads, who can open it (with or without an account), what they can do there, what happens after the job is filed, and that it opens on the live address, not a preview, and only once production has the page. Check it before printing is offered. (Nov 25: "where will that QR code lead to once i export have you thought that all the way through")
56. **When two parts of the app are tied, think every direction and every change through before calling it done.** For each link (registry ↔ library, codebook ↔ folders): what happens when something is added, renamed, re-typed, moved or removed on either side, who may do it, and whether it happens on its own. One side is the source; the other follows automatically, and a change started on the following side goes to the source first. (Nov 25: "whats happens when i add a folder in the chain... have you though this whole thing through end to end")
55. **SQL goes in the chat, ready to paste, every time, and only after checking the live database for what's already there** (its tables and columns, read-only); a table may exist from work on another branch. Use what exists before adding anything. When he needs to run SQL, put the full SQL in the message itself with one line on what it does; a file in the repo is only a copy, never the way he gets it. (Nov 25: "if i need to run sql you need to give it to me here why do i have to keep telling you")
54. **Document control follows the plant's own structure, and everything is wired into the graph without being asked.** Equipment files live in one library (Equipment Files) nested exactly like the operating areas: unit › equipment type › each piece of equipment. It is pushed from Operating areas or the site codebook (he names it, and picks its own library or a folder in one), pushing again only adds what's new, and nothing is copied: the unit pages pin their folders, each piece of equipment shows its folder's documents, and every folder is linked in the graph to its unit, type and equipment. Building the operating areas asks "push a library for this?" Every new feature writes its graph links the same day. (Nov 25: "make sure the graph is all linked up too i dont want to have to remind you")
59. **Materials are seen by work order.** Every material is tied to a work order, so the register is a list of work orders, each with its items (the bill of materials: No., qty, size, description, status) and what on it is delinquent (not in hand by its need-by or verify-by date, coming after the need-by date, short or wrong). Delinquent work orders lead. Never a flat list of lines with the work order as one column among many. Before building a view, ask how he works the thing (by work order, by equipment, by package), not how the table is stored. (Dec 1: "all material is tied to a work order seeing what items are in a work order and what is still delinquent is way more valuable")
60. **A button does exactly what its word says.** Preview shows it inside the app, in the app's own drawing viewer (FullScreenViewer: markup, pages, zoom), never a lesser viewer built beside it (rule 53), and never opens a tab or downloads; Print opens the printer dialog; only Download downloads. Never open a PDF in a new tab after a wait (the browser blocks it and it turns into a download). Something is marked done (printed, sent) when it's done, not when it's shown. (Dec 1: "why does the preview package button download a package thats not what preview means")
61. **Tools that change something come with Edit and Save.** A screen opens to look at; Edit shows the tools; Save keeps the work where it belongs (and says where: on the package, with the drawing's revision) and when it was saved; leaving with changes not saved asks (Save, Discard, Keep editing). Never tools whose work silently vanishes or silently saves. (Dec 1: "whats the point of all the editing tools if i cant edit and save")
51. **Count things as what they are.** Packages are counted as packages (one per piece of equipment), not as work orders; a number is never shown twice on one screen. One thing has one number everywhere: the bell, the Inbox tab and the middle of the Home and Inbox rings all count what needs you (late or your turn, `needsYouNow`), never one of them with the updates added in. (Nov 25; Dec 3)

---
62. **A printed sheet uses its page.** The package cover holds the contents with it on one page: the job, the photo (it keeps its room: under the job for a short list, beside it for a longer one), the list, and only what truly doesn't fit runs onto the next page. A QR on paper is small and in a corner, in the workspace's colors with its logo in the middle, and is proven to scan (two decoders, print resolutions, blurred and tilted) before it ships. The builder's page numbers are worked out the same way the print is, so they never disagree. (Dec 1: "with better formatting this can all be one page and why is the QR code so big and obvious"; "dont forget space for the image")
63. **One kind of thing has one shared piece, on paper too.** Every QR the app draws (package cover, drawing stamp, form codes, labels, hold cards, transmittals, the codes on screen) comes from `lib/brandQr` in the workspace's look; every page a printed QR opens is built from `components/public/Verdict`. Printed packages follow the design rules like a screen does: the app's type steps, ink and state colors, tracked-caps labels, status as a dot and a word, space instead of lines on short lists. Before adding a second way to do something, grep for the first. (Dec 2: "the qr code for the package is different than the qr code for the drawings ... things are getting scattered again"; "we dont want to be tacky or cartoon like but we want to be cohesive and stylish")
64. **Never write "turnaround" into a feature.** The app runs turnarounds, outages, shutdowns, capital projects, maintenance and small jobs. Any word that depends on the kind of job comes from the project's own type (`lib/projectType`, `useProjectType`: set in Setup, else read from the name): a turnaround's step-out says PRE, TAR, POST; any other job says PRE, JOB, POST, "Before the job". Grep a new feature for "turnaround" and "TA" before calling it done. (Dec 2: "what if the project is just a small project or anything non turnaround related ... its hardcoding in turnarounds")

## Before you say "done" (every time)

1. **His asks:** re-read his message; every item is done, or you say why not.
2. **Everywhere it applies:** grep the code for the component, the words and the pattern; list every screen, tab, dialog, email, print and slide it touches. Fix them all.
3. **Every state:** desktop, phone (320 px, his phone, and 375 px), the collapsed side menu, dark mode, a light-menu workspace; Admin, a regular member, a viewer or contractor; empty, loading, error, long names, lots of data.
4. **Before and after:** walk the job end to end as a user (what comes before this screen, what comes after). Nothing contradicts anything else in the app.
5. **The rules** in `docs/design-rules.md` that it touches.
6. **Look at it:** screenshot it and look like he would. Fix what's off before showing him.
7. **Checks:** type check, lint, tests.
8. **Say it straight:** what's verified on screen, what's only type-checked, what's left.

---

## Mistakes log (newest first; add one line each time he corrects something)

- Dec 3: "youre accent colors arent that good" then "its the pink that doesnt fit in ive sent you tons of stuff on how colors should be used and just today a literal formula". His reel that morning (DgSvcZOxMfO) had the golden-ratio formula; its download had failed and I never watched it. The app's button was a made-up mustard, Branding offered made-up salmon and pink buttons from around the wheel, and the late red on the navy card (#f87171) read pink. Rebuilt the colors on his formula (lime button with navy words for a blue brand, periwinkle soft color, navy deep), the on-dark red leans orange, every pink and rose swapped out, the accent never drawn as a line or ring. Lessons 67 and 68.
- Dec 3: "it only wants from file but why cant i take the picture and push all seamless". Photos went through the file picker; the one camera button took a single shot through the phone's camera app, then each photo waited in a list for Upload. Built the app's own camera (many shots in a row, one tap sends all), camera first and instant upload for equipment photos, and a Take photos button on package covers, package returns, drafting requests, project updates, slides and the profile photo. Lesson 66.
- Dec 3: Screenshots of Home ("43 things need you") and Documents, and a recording of the Plan tab: the layout "vomits things", huge tiles and fonts in your face, too many options, no thought for what to show first or how to keep people exploring; a new person would not know what to do; I fix one area and leave the rest dated (the QR look differs, the AI is flat, the dashboard is text). Answered with a clickable mock-up of a new layout for every main screen, phone and desktop, for him to mark up before it is built in. Lesson 65.
- Dec 3: His screen recording of the phone fix: "you tell me if that looks like good design". It wasn't. I had checked only 375 and 390 px on a project with a schedule grouped by category; his phone shows pages 320 px wide, on a project with no schedule grouped by equipment. The top bar's bell was cut off, the project name read "Crude Unit T…", the steps "Planni…", "Work order packages" stood one word a line beside its button, group names wrapped into a narrow column beside a cut-off line, "Group by" ran off the edge ("None" cut), "All eq…", past-job lessons ran a full screen each, the needs' names squeezed beside their status. Fixed at 320 px: the top bar fits, the name takes two lines, the step line shows names, buttons go under their titles full width, group names wrap the full width with their line under them, Group by and the Work tab's Show are pickers on a phone, the pickers read All units and All types, lessons are cut to four lines with Show all, a need's status sits with its value. Lesson 26.

- Dec 2: "im trying to use this on mobile... lots of scrolling... scroll side ways... this needs a mobile focused UI." The project page on a phone was the desk layout stacked: the header filled most of the first screen, the tabs scrolled away, Plan was 43 phone screens (work order cards about 330 px tall, every group open, 60 task rows), the phase chips wrapped to two rows, and Work opened on a timeline that scrolls sideways. Fixed: a slim header on phones, the tabs pinned at the top while you scroll (a new tab starts at its top), the phase as one picker, work order cards about half as tall, groups folded into an overview, 20 task rows at a time, and Work opens on the work order list on a phone. Plan is now 11 screens. Lesson 26.

- Dec 2: "everything needs to be in production." I pushed the step-out decisions (he'd said "push production") but left the equipment-type filter and one-by-one step-outs on preview and asked him to say push. Pushed. Lesson: when he's asked for production, finished and checked work in the same run goes too; don't park part of it on preview.

- Dec 2: The step-out's phases were hardcoded PRE / TAR / POST, "Before the turnaround", for every project. Fixed: named from the project's type (turnaround: TAR; outage and shutdown: their own word; anything else: JOB, "Before the job"); steps kept under the old name read as the middle phase. Lesson 64.

- Dec 2: The package's print looked dry and plain (boxed status, black rules, one size of everything), its QR looked different from the drawings' QR, and its landing page looked different from the drawings' verify page. Rebuilt: the cover and contents use the app's type steps, ink and state colors, tracked labels and a dot-and-word status, the photo has the app's rounded corners and shares the text's left edge, the QR is the piece that shrinks; one QR look for everything the app draws (lib/brandQr) and one verdict page for everything a printed QR opens. Lesson 63.

- Dec 1: The package cover and its contents were two pages with lots of empty space, and the cover's QR was big, plain black and the loudest thing on it. Rebuilt: the contents are on the cover (photo under or beside the job so it keeps its room; the list sets closer before anything runs on); the QR is 76 pt in the bottom corner, navy dots and blue eyes from the workspace's colors with its logo in the middle, and the builder's page numbers match the print. Checked the QR decodes from the app's own PDF. Lesson 62.

- Dec 1: Two work orders sharing one package showed as two separate rows, each with its own Package link ("no way of knowing... at a scan"). Fixed: they sit together under one heading (One package for these 2 work orders · equipment · status · Open the package), joined by a line down the left. Rule: show relationships in the layout, not in a line of small text.

- Dec 1: "QR code to package still useless": his scan opened the live app's "Nothing here" page. The live app (master, Nov 25) has no /r page; the preview does (master is 33 commits behind, fast-forward). Only a push fixes it, and old prints then work with no reprint. Lead with the one thing that fixes it, not a list.

- Dec 1: The markup SQL failed ("column updated_by does not exist"): document_markups was already in the live database (Sept 3 work on another branch, one row per document, revision and person), and I wrote a new table without looking. Fixed: Save uses the existing table; no SQL needed; the original migration is back in the repo. Rule 55: check the live database before any SQL.

- Dec 1: The viewer had markup tools but no Save: package marks saved silently on close, a drawing's were lost. Fixed: View/Edit modes, Save with "Not saved yet / Saved 12:04 PM", asked before leaving; drawings' marks saved per revision (document_markups SQL). Rule 61. Also added page thumbnails with a size slider.

- Dec 1: "The QR goes to nothing." The QR opens the production address's /r page; production (master, Nov 25) doesn't have that page yet, and the project's Vercel addresses answer with Vercel's sign-in. Fixed what code can: the app checks, as a phone would, whether the QR's address opens the package page and says so on the package before printing. The rest is his: say push, make production public in Vercel, set NEXT_PUBLIC_SITE_URL.

- Dec 1: I fixed the package preview with a new bare PDF viewer instead of the app's drawing viewer ("i already have a pretty decent pdf viewer... its an editor"). Rule 53 again: never a weaker side door. Fixed: packages open in the drawing viewer with its markup; marks are kept on the package by sheet and print on every copy; Approve and Print for the field are its main button; on phones the viewer now fits the page and its buttons. Before building any screen piece, grep for the app's own (viewer, picker, uploader, table) and use it.

- Dec 1: The package Preview button downloaded the PDF: it opened a new tab after building, the browser blocked the tab, and the fallback was a download. Print did the same and marked the package printed before anything printed. Fixed: Preview and Print show the package in the app; Print opens the printer dialog (pages drawn as pictures where the browser can't show PDFs); marked printed only when printed or downloaded. Rule 60.

- Dec 1: The Materials tab was a flat list of lines with the work order as one column ("trash... narrow sighted"). Every material is tied to a work order. Fixed: the register is by work order, each with its items and what's delinquent, delinquent work orders first. Rule 59.

- Dec 1: "I still can't find it" (the package kit). He was likely on the production address or an older preview link, which don't have it (each Vercel deploy has its own fixed link). Fixed: the kit is also on the Materials tab, where he'd look for a bill of materials. Rule: when he can't find something, give the exact link it's on and the clicks, and put it where he'd look for it.

- Dec 1: Adding the BOM to the package kit wasn't findable: the kit was behind a "⋯" menu, a "Check the kit first" link that only shows before packages are built, and a small "The kit" link; inside, one "Add sheets" button asked what the sheet was after the upload. Now: a "Package kit" button on the scope list, a Bill of materials row in every package ("Add your BOM sheet"), a Bill of materials section in the kit with its own button, "Use your own" on cover and contents, "Add a form", drop PDFs on the kit, and "Add it to all N packages" for packages built before. Lesson 58.

- Nov 25: "The cover sheet isn't the letterhead." His packages are on a project with no letterhead of its own; the letterhead was uploaded on two other projects, and I'd only looked at the package's project. The company letterhead is the same on every job: a project without one now uses the workspace's (the newest saved on any project), and the builder says where it came from. Lesson: check the change against his real data (which project his packages are on) before saying it works.

- Nov 25: He asked where the package cover's QR leads once exported. It opens the package's page (/r/<code>), but that page is only on the preview so far, and with no production address set a print from the preview carried the preview's address (behind Vercel's sign-in). Now: the QR uses the production address Vercel gives every build, the builder says where the QR opens and warns on a preview, and the codes can be signed with their own secret so rotating the database key never breaks a printout. Also found: Preview printed "Filed" on a draft's cover; it now says the package's real status. Lesson 57.

- Nov 25: Equipment Files was one-way and one-time: new units and equipment didn't get folders on their own (41 units missing), type folders had no codebook number, re-typed or renamed equipment didn't follow, and a folder made in the library did nothing to the registry. Rebuilt as a two-way link: the registry and codebook are the source and the library keeps itself in step (makes, numbers, renames, moves); a folder made in the chain asks for the unit, type or equipment and adds it to the codebook or registry. Lesson 56.

- Nov 25: I told him I couldn't check the database when I can read it. Read-only checks of the live rules then found: the pushed library had no access rules (so every member could add and change), the filing step skipped the library's own rules, and only Admin and Document Control can make folders. All fixed. Lesson: check against the live database (read-only) before saying something can't be verified.

- Nov 25: I wrote the SQL for the Equipment Files map into a repo file and didn't paste it in the chat. He has said this before. Lesson 55: SQL goes in the chat, ready to paste.

- Nov 25: Filing a drawing "to the equipment for good" asked him to pick a library that didn't exist yet, and didn't say where the file would go. Rebuilt: the Equipment Files library is pushed first from Operating areas (or the codebook's Units tab), nested unit › type › equipment, linked to unit pages, equipment pages and the graph; filing then goes straight into that piece's folder and says so. Also found running the checklist: X-1 (unit 20) and X-01 (unit 30) read as the same tag, so X-1's page said "Not in the equipment list". Links now carry the equipment number, and a tag that could be two pieces asks which. Lesson 54.

- Nov 25: Adding drawings to a work package was a plain name search that ignored the work order's equipment and the app's own find service. Rebuilt: the equipment's documents are offered up front, the app's full search is there, files drop anywhere on the package, and equipment with nothing on file gets offered the new files for good (filed in document control, tagged to the equipment). Lesson 53.

- Nov 25: The imported work order list read by equipment (equipment name in bold, the WO number small and grey on the right), hid the date added, who added it, the equipment number and some notes, and cut groups off behind "Show all". Rebuilt as a work order register (lesson 52). Also: I had reported dark mode as checked for the kit setup when the test hadn't switched the app to dark; re-checked for real. Lesson: look at every screenshot before saying a state was checked.

- Nov 25 (found by running the checklist, before he did): on a phone, a tap on "Check the kit first" landed on "Not needed for this job" under it: the touch-size trick for text links made stacked links overlap. Fixed at the root (37 links app-wide). The builder's "Scan pages" saved everything as "Scanned pages (n)" and never read the form's code: it now swaps a signed form in by its code, or asks which form or a name. The cover's QR is now also a clickable link with the address printed. Lesson: tap every control on a phone, not just look at it.

- Nov 25: The package kit dialog opened way down the page with the dim only over the Plan panel. Cause: page sections keep their entrance animation's transform (`both` fill), which traps any fixed overlay inside them. Fixed at the root (entrance animations end with `backwards`) and the package dialogs moved to the shared Modal. The same screen also showed "0 of 69" four times, counted work orders as packages, and had "Set up the package kit" twice. All fixed.
- Nov 25: The package kit only took a cover, a contents page and blank forms in fixed slots, with fields placed by hand. He wants to say what each sheet is and have the app read its labels and fill them. Rebuilt: one "Add sheets" door; he says what each sheet is (cover, contents, form, reference); the app reads its labels, off a scan too (OCR), and suggests each fill; he keeps, changes or drops them, or prints it blank. A contents page with its own headings is written under them.

- Nov 25 (found by running the checklist, before he did): the backup's floating progress card was missed when running work moved into the side menu; a schedule-started project didn't take new work orders from a re-imported schedule; the new-project dialog clipped on a phone and told phone users to "drop" a file. All fixed. Lesson: the checklist finds these; run it every time.
- Nov 25: New project made everyone go list, scope, shifts, check, then later "import the schedule". Fixed: ask how to start (schedule, list, empty); a schedule's work orders are the scope.
- Nov 25: Side menu went through four rejected versions (random "+ New", "Recent projects", hiding tools under More, "Checked out to you", "Jump back in", an "Ask the library" box that duplicated Intelligence). What worked: a mock-up first, then build. Kept: Work / Site / Tools, the admin toolbar, running work moved out of the corner cards, On now.
- Nov 25: Phone sign-in needed scrolling and had a 4 px misalignment. Fixed: fits one screen, one left edge.
- Nov 25: Side menu edge tab and the phone's menu button clashed. Fixed: one toggle in one spot.
- Nov 24: Suggested schedule added crews mid-job. Fixed: crews fixed from day 1; sequence first.
- Nov 24: Materials form was huge. Rule: rows like a spreadsheet; owners on each item.
- Nov 20: Restyle dropped the equipment column's photo buttons and made it scroll sideways. Rule: never lose function; wrap down.
