# Design rules

The rules every screen of Manufacturing OS follows. They come from the 31 design reels the owner sent, read frame by frame (on-screen text, captions and speech), plus the standards those reels lean on (Apple and WCAG). Per-reel notes, with what each reel shows, are in `docs/design-rules/` (reel-notes-A to D).

## How to read this

- **RULE**: must hold on every screen, not only on the kind of screen the reel filmed. A login reel's field rule is a rule for every field in the app. Breaking a rule is a bug. Each rule has a **Check**: how to prove it holds.
- **IDEA**: a good pattern to use where it fits. Optional.
- **Not for us**: rejected, with the reason.
- **Settled**: where reels disagree, the decision is written once and applies everywhere.
- Reel IDs (like `Deq_kvJBI3g`) are Instagram post codes: instagram.com/reel/ID.

Our tokens live in `app/globals.css`. Type: 12 / 14 / 16 / 20 / 26 / 42 px (caption, body, reading, section, title, hero). Radius: 6 / 8 / 12 px (chip, control, panel). Controls: 40 px tall, 44 on touch screens.

---

## 1. Fields

**F1. Every field is 16 px on phones and touch screens.** Inputs, selects, text areas and rich-text boxes, on pages and in dialogs, upright and sideways. Why: iPhone Safari zooms the whole page when you tap a field under 16 px. Check: crawl every page on a phone, upright and sideways; every visible field computes 16 px or more. (Deq_kvJBI3g, Df4WVGIBO2k, DW87CGQDKbY)

**F2. A visible label above every field, lined up with its left edge.** It stays while typing and never floats or moves. The placeholder is only an example, never the name. A search box with only an icon still needs a name for screen readers (aria-label). Check: no field without a label or aria-label; no label centered over a left-aligned field. (DdxddtWBsl_, C5Ih77VOcm2, Df4WVGIBO2k, DauPSfKIycn, DeefFnvTwrm)

**F3. Rules, formats and units stay visible under the field** ("At least 8 characters", "Tag like P-2001", "psig"), not only in the placeholder, which disappears at the first key. Check: no format or unit that exists only as placeholder text. (DdxddtWBsl_)

**F4. The field edge is 3:1 against its background, in both themes.** No underline-only or fill-only fields. Check: measure `--color-border-control` against surface and page. (C5Ih77VOcm2, Df4WVGIBO2k, DfFL1glpnYi)

**F5. Focus is a 2 px accent ring with a 2 px gap, on every focusable control.** Focus never changes the border width or moves anything. Check: tab through a page; every stop shows the ring. (DdxddtWBsl_, Deh4XHEqzX_, Df4WVGIBO2k, Ddg450QpmE2)

**F6. Every field state is designed:** rest, hover, focus, filled, error, disabled or read-only; composers also multi-line, uploading and working. Filled goes back to neutral: no green check on every valid field. (Deh4XHEqzX_, Ddg450QpmE2, DeefFnvTwrm)

**F7. Every field sets the right type, inputmode, autocomplete and enterkeyhint** (email, tel, numeric, one-time-code, current-password, new-password, search, send). Paste is never blocked; password managers always work. (Deq_kvJBI3g, Df4WVGIBO2k, DeefFnvTwrm, DfaHwqVu06h)

**F8. Every password or secret field has a Show button.** With Show there is no "Confirm password" field. "Forgot password?" sits on the password row. Check: every `type="password"` uses `PasswordInput`. (Ddg450QpmE2, DeefFnvTwrm, DfFL1glpnYi, DdxddtWBsl_)

**F9. Mark "(optional)" on the few optional fields;** don't star every required one. (DauPSfKIycn)

**F10. Multi-line boxes grow with the text up to a limit;** the toolbar and send button stay put. (Deh4XHEqzX_)

**F11. Attachments upload inside the box** with name, size and progress per file; no extra dialog. (Deh4XHEqzX_)

**F12. Fill in what we already know.** The lookup field comes first, suggestions show under it, a pick fills the rest (still editable). Reuse earlier answers. (Del7XTgsuwI, De1Swx4hE8W) That covers what the app knows without being asked: the project's unit, the equipment and its documents, the package's drawing, the person signed in. Each goes in as a proposal that can be changed, one line says what was filled in (S8), and a proposal is saved only when the person saves. Where the form needs something that is missing, it says so at that field and lets it be added there. (owner, Dec 17, 2026; lesson 110)

**F13. Code entry:** one box per digit, focus on the first, moves on by itself, paste fills all, Backspace steps back, `one-time-code`. `app/share` CodeBoxes is the model. (DeefFnvTwrm)

**F14. Consent, acknowledgement and sign-off boxes are never ticked in advance.** The confirm button stays off until the person ticks. "Keep me signed in" is a clear choice on a full-size row and starts off on shared PCs. Check: no `defaultChecked` or `useState(true)` on an acknowledgement. (C5Ih77VOcm2, DdxddtWBsl_, Ddg450QpmE2)

**F15. A form is never inside a form, and every button in a form says its type.** A small adder inside a form (a craft, a tag, a chip) is a plain wrapper with a `type="button"` button and its own Enter key. A form inside a form sends the whole page away in Chrome and Safari (the address loses its tab and the person lands at the start); a button with no type sends the form. Check: `lib/__tests__/noFormInForm.test.ts`. (owner, Dec 17, 2026; lesson 112)

## 2. Errors and checking input

**V1. When to show an error.** First when the person leaves the field or presses the button, never while they are still typing the first time. After that, check on every key and clear the error the moment it is right. Settled: one reel checks while typing, another on leaving the field; this rule is both, in order. (Df4WVGIBO2k, Ddg450QpmE2, DgDnREtkizp)

**V2. The submit button stays pressable.** Pressing it with gaps marks every missing field at once and moves focus to the first. A button may be off only when what is missing is obvious (code boxes), and then it says why in words. (Ddg450QpmE2, DeefFnvTwrm, DgDnREtkizp)

**V3. The message says how to fix it and matches the real problem.** "Enter a tag like P-2001", not "Invalid format". Empty, wrong format and duplicate get different words. (Df4WVGIBO2k, Ddg450QpmE2, DgDnREtkizp)

**V4. Error = red edge + icon + message under the field,** tied to the field (aria-describedby). Never color alone. `FieldError` in `components/ui/Field.tsx`. (Ddg450QpmE2, Df4WVGIBO2k, Dd8tUtdhVYZ)

**V5. Errors keep everything the person typed.** (DdxNRopKTZo)

**V6. Errors appearing or clearing never shove the page;** the line is reserved or eases open, and the submit button stays under the thumb. (Ddg450QpmE2)

**V7. A green check only after a value is really checked or saved.** (DgDnREtkizp)

## 3. Buttons and actions

**A1. One solid accent button per screen and per dialog.** Everything else is outline, plain or a link. Several "create" actions share it as "New ▾". (DdxddtWBsl_, DdxNRopKTZo, DfMkz9JB-xC, Dd-o8qwRHYh, Df9fWE8hcgI)

**A2. Destructive actions never look like the main action.** Delete, Reset and Cancel are neutral; deleting asks first and names the thing. (DdxNRopKTZo, Df9fWE8hcgI)

**A3. Actions on an item live in one ⋯ menu,** not a row of icons on every row or card. (DfMkz9JB-xC)

**A4. Every icon has a word.** Bottom tabs and menu items show the word. A toolbar icon on desktop has a tooltip and an aria-label; tooltips alone don't work on touch. (DfreUkyBNQg, DfMkz9JB-xC)

**A5. The same action is not offered twice on one screen.** (Dd-o8qwRHYh)

**A6. Show the 3 to 5 tools people use daily;** the rest go behind More, one tap away, grouped by job. Every extra equal choice slows the decision (Hick's law). (DfreUkyBNQg)

**A7. Button words are verbs that say what happens:** "Issue Rev C", "Turn on", "Not now". Never OK, Yes or Submit on a decision. (DewJMeuBL_s, Del7XTgsuwI)

## 4. Feedback

**FB1. Every tap answers within 100 ms** with a pressed look (darker, or 0.98 scale). Rows and icon buttons too. (DdxddtWBsl_, Ddg450QpmE2, DfFL1glpnYi)

**FB2. Work and result show inside the button, same spot, same size:** "Saving" with a spinner, then "✓ Saved" for about half a second. Working words end in -ing; done words are past tense (Locking, Locked). (DdxddtWBsl_, DeefFnvTwrm, Ddg450QpmE2)

**FB3. While a request runs:** no second press, fields frozen, conflicting links and buttons off. (DeefFnvTwrm, DdxddtWBsl_)

**FB4. A running job turns its button into Stop or Cancel in the same place.** (Deh4XHEqzX_)

**FB5. Success shows on the thing acted on** (row "Issued ✓", report header "Locked ✓"), not only in a toast. (DeefFnvTwrm, DewJMeuBL_s)

**FB6. A slow action shows progress at the control at once** ("Opening camera", "Reading 3 of 12 sheets"). (DewJMeuBL_s)

**FB7. Quick personal actions update at once;** record actions wait for the server. Star, follow, mark read and tick a step show instantly and undo themselves if saving fails. Approve, sign, issue, check out and transmit wait for the server (audit trail). (DcmoHfNJDWO)

**FB8. A copy says what was copied** ("Copied DWG-2001-A"). (DfMkz9JB-xC)

## 5. Touch and phone

**T1. Tap targets are at least 44 px on touch screens** (`pointer: coarse`); a mouse keeps the compact size. Nothing anywhere is under 24 px. Why: thumbs miss 28 px buttons. Settled: a raised source number inside answer text takes taps over 32 px tall and as wide as the number (`.ui-hit-y`): the lines are 26 px apart, and a taller or wider area takes taps meant for the line above or below or for the number beside it. Check: crawl on a phone for controls under 44 px. (DdxddtWBsl_, Deq_kvJBI3g, Df4WVGIBO2k)

**T2. Every screen works at 320 px wide** (the owner's iPhone shows pages 320 wide; 375 and 390 are common too); the page is never wider than the screen. Check: `scrollWidth` equals the window width on every page. (Deq_kvJBI3g)

**T3. Under 640 px, wide tables become cards:** ID and status on top, bold title, 2 or 3 label and value rows; overdue in red with the word. (Deq_kvJBI3g)

**T4. The main action sits where the thumb is.** Fixed bottom bars leave room for the iPhone home bar, and the page leaves room so the last row is never under a bar or floating button. (De1Swx4hE8W, Deq_kvJBI3g)

**T5. A one-field step focuses itself with the right keypad;** the main button stays visible above the keyboard. (DfaHwqVu06h)

**T6. A sideways-scrolling row shows part of the next item,** so it is clear there is more. (Del7XTgsuwI)

**T7. Big numbers never wrap:** no line break, even-width digits, the sign stays with the number. (Deq_kvJBI3g)

**T8. Phone bottom sheets show a grab bar and close by swiping down.** (DcmoHfNJDWO, DfaHwqVu06h)

**T9. Installed on a phone there is no browser bar,** so every screen below the top has its own ← back, nothing blocks the swipe-from-left-edge back, and lists refresh by pulling down. (DcmoHfNJDWO)

## 6. Type

**TY1. One family from the product's world:** Barlow (industrial signage), self-hosted, `font-display: swap`. Never the default system font. (DfPJo9UBJ7D)

**TY2. Font sizes only from the scale, nothing in between:** 12 / 14 / 16 / 20 / 26 / 42. Each kind of information stays on its own step. Settled: the reels show four-size scales; we keep six because dense tables need a caption step and pages need a hero number. Check: no `text-[Npx]` or `text-xs/sm/base/lg` in components. (DfmTDE1B6uX, DfPJo9UBJ7D, DW87CGQDKbY, Df-drL4jt7Z)

**TY3. No text under 12 px.** Check: crawl finds no visible text under 12 px. (C5Ih77VOcm2)

**TY4. Reading text and every field are 16 px on phones.** (DW87CGQDKbY, Df-drL4jt7Z)

**TY5. The title is the largest and heaviest;** the subtitle is quiet; the eye goes title, then content, then action. On a hero, one thing is huge and the rest small; skip the middle sizes. (DdxddtWBsl_, Dd-o8qwRHYh)

**TY6. Monospace only on strings people copy** (IDs, document numbers, tags). Names and messages stay in the text font. (DfMkz9JB-xC)

**TY7. Weight rises with size.** Settled: two reels say two weights; a dense work app needs one more step, so we use 400 text, 500 labels and controls, 600 headings, 700 hero numbers, and no others. (DfPJo9UBJ7D, Df-drL4jt7Z, DdxNRopKTZo)

**TY8. Legal and consent lines in sentence case at a readable size,** never tiny capitals. (DauPSfKIycn, DfaHwqVu06h)

## 7. Color

**C1. One accent, and it means only "you can act here" or "you are here":** the main button, links, the focus ring, the current tab or menu item. Never status, titles, icons or decoration. (Dc-4jNbtyJg, DdxNRopKTZo, Dd-o8qwRHYh, Df9fWE8hcgI, DfIaULMIRC-)

**C2. The accent covers a small area** (about 10% of the screen: 60 base, 30 surface, 10 accent). No third color at equal weight. (Df9fWE8hcgI, DfIaULMIRC-)

**C3. Every text level passes 4.5:1 in both themes,** hints and placeholders included; edges and icons that carry meaning 3:1. Bright accents fail as text on white (2.3 to 2.6:1): use dark text on bright fills. Check: measure every text token against every surface it sits on. (DdxddtWBsl_, C5Ih77VOcm2, DfIaULMIRC-, DdxNRopKTZo)

**C4. Light and dark swap role tokens, including the button and its text;** button text passes 4.5:1 in both. (DfmTDE1B6uX)

**C5. Colors come only from our role tokens** (page, surface, text, muted, faint, accent, on-accent, state-*), never the framework palette or a hex typed into a component. (DdxNRopKTZo, DfmTDE1B6uX)

**C6. No decorative gradients, no colored icon tiles beside numbers or titles, no icons or avatars that carry no information.** Settled: a faint light-to-dark change on the sign-in card is allowed, and a one-color wash fading into a focal card (C9); a gradient between hues never. (Dc-4jNbtyJg, DdxNRopKTZo, DdxddtWBsl_)

**C7. Color is never the only signal.** Status has a word or icon; color swatches and color-coded items carry a word. (Dd8tUtdhVYZ, Dd-o8qwRHYh, Ddg450QpmE2)

**C8. The colors come from the golden-ratio formula.** From the main color, on the hue wheel: accent = hue turned back 137.5° (360 ÷ 1.618 = 222.5; 360 − 222.5 = 137.5); complementary = saturation × 0.382 at brightness 81%; contrast = brightness × 0.382. Main: links, tabs, focus, current item. Accent: the main button's fill only (never a line, ring, tint or text: a light accent can't be seen as one). Complementary: soft marks and words on the deep shade. Contrast: the side menu in dark mode and the words on a light accent; in light mode never a card or the side menu (C9). No hue is picked around the wheel; when the turn lands on the late red, the same angle the other way. Status keeps red / amber / green; no pink or rose anywhere. The site map's kind colors are not made from the brand either: like status, they are one fixed, tested table (C10), because the brand can't give five colors that stay apart. Check: `lib/brandColors` `golden()`, and grep for pink, rose and fuchsia. (DgSvcZOxMfO; owner, Dec 5)

**C9. No hard jump from light to dark inside a page.** A dark card on a white page reads as a sticker. A card that must stand out uses a soft wash of the complementary color fading into the surface and a slightly warmer edge (`.hero-soft`). The side menu follows the same rule: in light mode a tinted menu is the page with a soft wash of the menu's own color (`menuTint`) and dark words, never the deep shade beside a white page; deep only in dark mode. Color changes are gradual and blend with what's around them. The sign-in stage and public header keep the deep shade (`.surface-door`, `--door-*`); viewers keep their dark frame around a drawing. Check: in light mode, nothing in the app shell or content area is dark except viewers: no `surface-side` card, no `--color-ink`, a side menu with dark words, and no `--color-text` fill (a black bubble, number tab, dot or switch): text color is for words. The Intelligence chat follows it too: your question is `.chat-mine`, the answer `.hero-soft`. (Owner, Dec 4, twice; Dec 10)

**C10. Map palette and symbols: every floor on the site map has its own color, and every thing its own symbol,** one table for light and dark (`components/graph/graphTheme` `KIND`, symbols in `components/graph/mapSymbols`), the same on the 3D map, the 2D web, the tree map, the layer switches, the legends, the cards and the charts' categories 3 to 7. Fixed like status, never made from the brand. By role (light / dark, symbol):

| Role | Light | Dark | Symbol |
|---|---|---|---|
| Site | #1f2a38 | #edf2f9 | pin (dark ink) |
| Operating area | #0069a4 | #5296df | unit (blue) |
| Equipment type | its type's color (below) | | its solid symbol, drawn larger than its pieces, never in a circle; violet #926fd4 / #d1befe only for a type with no known symbol |
| Equipment | its type's color (below) | | its own symbol: pump, compressor, exchanger, heater, column, tank, drum, reactor, filter, mixer, valve, or a plain equipment mark; teal #04999b / #4bc7be only when the type is unknown |
| Equipment group | #926fd4 | #d1befe | ring with the equipment mark |
| Project | #383492 | #805ddf | diamond (indigo) |
| Projects group | #383492 | #805ddf | ring with the diamond |
| Library | #66492c | #cebaa2 | books (brown) |
| Status group | #5f7b90 | #7da1b6 | ring (slate) with sheets |
| Group of documents | #968368 | #a59277 | ring with sheets |
| Not placed yet | #5f7b90 | #7da1b6 | dashed ring |
| Document | #b2a28d | #887764 | sheet (sand, with a #806e58 1 px edge on light) |
| Any other group | #64748b | #94a3b8 | ring |

Each equipment type has its own color (`graphTheme` `EQUIP`, read through `markHex`), the type and its pieces alike, light / dark: pump #3581e5 / #327feb, compressor #165e7e / #54c9fa, exchanger #00878b / #96fbe8, heater #512e1c / #eacbb8, column #7164a9 / #ac8bfe, tank #737735 / #aeb765, drum or vessel #193c4d / #b9d8f3, reactor #3a2770 / #8573bf, filter #6f968a / #70a996, mixer #8386b5 / #8f9bc8, valve #666666 / #76848c, other equipment #4c4c4c / #b4b7b7. Picked by a test, not by eye: every pair at least 9 apart (OKLab × 100) and at least 6 for color-blind eyes, 3:1 on the map's page, at least 11 from every status color, none in the pink band, and the test file checks it (`lib/__tests__/graphPalette`). (Owner, Dec 8: "each different type of equipment should be a different color ... the circles around the equipment icons is what makes ... them being indistinguishable")

A thing on the map is drawn once, and a name belongs to one symbol. A point's name is its words alone: its symbol is already there, and a second small copy in front of the name reads as one more of the thing (a type and its two heaters showed six heater symbols) or puts an equipment symbol in front of words about documents. Only a floor's name, which has no symbol beside it, carries its mark. A name sits 3 px off its own symbol and keeps 6 px clear of every other symbol and its ring: it takes the first clear spot of eight round its symbol (over, right, left, under, then over or under running to a side), and where none is clear it waits until you come closer. Three may give way, and only so far: what you picked and a piece on the running flow are named whatever symbols stand round them, on the spot with the most room, wherever a spot is free of the map's panels, bubbles and other names; what you found is named unless it would lie on a symbol; a group's name may lie on its own pieces, never on another's. A spot needs 8 px clear for a name to come in and 6 px for it to stay, so a name never flips between two spots, and pointing at a thing never moves another thing's name. A picked group's wheel lies flat on its floor (the Ball aside), so from every side and tilt a type's symbol stands clear of its pieces and larger than they are. Check: `lib/mapNames`, `lib/mapGather`, and on screen with `?mapdebug` (`__siteMapNames()`): no name on another thing's symbol. (Owner, Dec 15: "there are multiple icons ... for a unit with two heaters things reads strange")

A library on the map is filed the way the library is: library › folders › subfolders › documents, in the library's own order (hand-set first, then counting order: 1, 2, 10), empty folders too, never number groups hung off the library. A folder is drawn as a folder (brown, a folder symbol) and hangs under what holds it like documents do; a folder that is the only thing its parent holds opens with it; a folder of more than 14 documents splits them into number groups inside it. (Owner, Dec 8: "showing some children as roots")

Every map with colors carries a Key on it, for what that view draws: on a desk a small panel on the map's left edge (foldable, remembered), on a phone a Key button beside Layers. It lists the kinds, each equipment type with its color and symbol (most common first), and what is lit now. (Owner, Dec 8: "i dont see a legend for color site unit equipment etc etc")

What a document covers is always in sight where it is filed: a line above a library's or folder's folders ("Covers the whole site, guessed from the library's name · Change") and one in a document's panel, each with its source (set here, from a folder, from the library, or guessed). The sheet behind it offers "As above" first, then the four choices, each with one line of help; a site-wide choice adds the equipment types it governs (suggested ones marked, none drawn as lines) and a comparison document adds "Our document it compares with". Saving says what changed in the page's notice. People who can't change it see the same sheet read-only, the button says Why, and only what is set shows. (Owner, Dec 8: "the eps are applicable everywhere and should probable jut be tied to the site")

A count bubble on the map is a button: a tap opens its group's card, which says what the count is made of and lists each one. A gap says its kind (no documents tied to it, or a unit or equipment document not tied yet; a site-wide or comparison document is never a gap) and its link is Tie it, which opens it on the Full map. (Owner, Dec 8: "it just tell me theres gaps i cant click and find out what its talking about")

Each floor of every view is its own color: next floors at least 13.5 apart (OKLab × 100) and at least 6 for color-blind eyes, in all four views (Areas: site, areas, types, equipment, documents; Equipment: site, types, equipment, documents; Documents: site, libraries, statuses, documents; Projects: site, projects, groups, equipment, documents). A group (other than an equipment type) is a ring in its kind's color with the symbol of what it holds inside. Symbols are generic, plain-shape P&ID style (a pump's eye, a column's trays, an exchanger's zig-zag): solid shapes read at 8 px, their cut details show from about 12 px, and a point too small for a symbol stays a plain ball. The equipment symbol comes from the type name (Pumps, Towers / Columns, Exchangers, Heaters / Furnaces, ...), and the hover card says it in words ("Equipment · Pump"). Each floor is a deck in the color of what stands on it: a faint wash (3% on light, 4.5% on dark) out to a light band and edge line in the same color (band 11% on light, 16% on dark; line 42% / 50%), lighter than the symbols. Shading on the map stays faint everywhere: the lines show the shape, fills only hint (area patches on the ground 3 to 4% on light, contact shadows 7%, the Ball's edge 10%). (Owner, Dec 8: "in the ball or things the shading is a distraction", "if you do do shading it has to be way more subtle") The band and line run outside the ring of things, past a clear lane on screen (about 14 px, sized to the zoom and the tilt, so the near and far sides of a slanted ring stay clear too), so no symbol ever sits on the floor's edge or reads as part of it. (Owner, Dec 8: "the line on the floor is the same color as the icons its terrible") Every fill is at least 11 from red, amber and green, and 3:1 on the map's background (a light document 2.3:1, carried by its 3:1 edge). Banned bands: hue 300 round to 15 above chroma 0.03 (pink, rose, magenta); hue 15 to 110 above chroma 0.06 (reads as late or your turn; stone and sand are allowed); hue 135 to 165 above chroma 0.04 (reads as done). A new kind takes a family and a symbol, never a hue from those bands. What you pick is a ring in the main color (C1), never a repaint.

Lines and rims: a link is as wide and as deep in color as what it carries (the documents and equipment under it, on a log scale against the biggest): a thin line for one thing, up to about 3.5 px, darker toward ink on a light page and lighter on the night map, and the strongest have a soft glow in their own color, so you can see at a glance which links hold the most. (Owner, Dec 8: "the link lines should be easier to see and have a darker or glow or something showing when links are stronger than others") A parent with three or more things runs one header line to a junction and branches from there (a pipe header, not a starburst). The junction leans toward its things only when they sit to one side; a parent on the middle of the map (the site over its areas) drops its line straight down into the open middle of the ring and branches from there, so it never looks like it feeds one thing. (Owner, Dec 8: "why is the line from the epicenter of site off senter it appears its only going to one thing") The links you are following are never hairlines you have to hunt for: Find's way down from the site to each match, the pick's own links, the branch you point at or picked and the link under the pointer are firm lines (1.25 to 2.25 px, the same width near and far) with a thin edge in the page's color, so they read clear of everything behind them; the last hop into many matches is finer, so a big group's fan stays light. (Owner, Dec 8: "i find most 3d graphs are hard to see links its a hunt") Every point has a 2 px rim in the page's color, so lines and floor edges stop short of it and each symbol reads crisp. What's lit gets a ring in its own color (a still glow on the night map); something watched gets a dashed amber ring (the star's color). The map's shape (Tower, Flat, Exploded, Ball, Vase, in `lib/mapShapes`) keeps each area on its side, each floor a ring and documents hanging off their owner; only the positions change. The map opens pulled apart (Pull apart on), and a view you saved keeps whatever you chose after that. (Owner, Dec 8: "the pulled apart state should be default") The Ball is an orb with the site at its center: each floor a shell around it, the shells spread out so the inner ones are never bunched at the middle (each at least the outer shell × √(its place / the number of shells)), each area a fair slice of the orb (never under 0.8 of an even share), and framed from above so you see the shells around the site. (Owner, Dec 8: "the ball still isnt a orb with the site as an epicenter")

Point sizes: one floor is one size where it stands, and the view shows it the way real things look: nearer is bigger, farther is smaller (from half to twice its size), never the other way round. The room a point claims is its size at the middle of the view, so turning never folds anything away. The size never swells with a count or a status. Sizes on a desk (the `SIZE` table in `SiteMap3D`): site 28 px, areas 26, types 24, equipment 18, documents 14, and the first floor under the site 12% larger (areas 29; types 27 in the Equipment view); a phone scales them all together. Where a point has no room it folds into its group (see "Nothing on the map piles" below); it never shrinks to fit. In Expanded too: a floor's fitted size comes first and nearer-bigger after it, so the front of a floor is always bigger than its back, and no symbol goes under what it reads at there (13 px, 15 on touch; documents 10 and 12): pulled far back over a crowded floor, neighbours may touch rather than turn to specks. At the default desk view equipment is about 19 px in front and 9 at the back. Check: `__siteMapPts()` with `?mapdebug=1` gives each point's size and depth. (Owner, Dec 8: "i think icons should be bigger", "its dumb that some are smaller than others"; Dec 9: "in the normal 3d view the object far away are large and the ones up close are small it doesnt make sense"; Dec 10, again: "the god damn icon are too ... small the ones farther away on the same level are bigger") The Full map draws a piece of equipment with its type's symbol, the same one the Key shows, never a generic chip. On a phone, the map's Key, Shape and Layers menus stop above the tab bar and scroll inside if they need more room.

Map bubbles say what they count, in words: "3 need you", "2 gaps", "4 changed", "1 in work", never a bare number. They sit beside their point (never on its name), the most urgent first (late, your turn, gaps, the rest), never on each other, and on a narrow map only the few most urgent (4 under 560 px, 6 under 900 px); the list under the map has them all.

Nothing on the map piles into anything: every piece on a ring gets the same slice of it (a type with 40 exchangers is never squeezed into the room of 10), about 44 map units each, and a floor with many more things than the floor above it (240 pieces of equipment under 29 types) stands in a band of up to 4 rows, each type's pieces together under it, so each gets about the room the Ball gives it (0.58 of its type's) instead of a sliver of one thin ring; in the Vase a floor is never so narrow that its things get less room than the things under them. A child is drawn near its parent's size, never a fraction of it (owner, Dec 9: "the children are renedered a fraction of the size of the parents"; check: `__siteMapNest().floors` gives each floor's room and px). A symbol is never drawn wider than 62% of the gap to its nearest neighbour, at any zoom, so up close they keep clear space between them. What stands is decided by zoom alone, never by the angle: each thing claims room where it is laid out (a floor as it lies, never halved for the usual tilt; a Ball whole, with half again the room, since its near and far sides share the screen), times the screen px a map unit takes from here. The site, its floors' headings, the projects heading, the status marks, the pick and its trace always stand, and so does what you opened (a library's folders, a folder's documents). Everything else stands by the map's mode, never by crowding: a group is all there or closed, never a few of it, since a group showing 2 of its 40 reads as holding 2. Collapsed (the default; phone: under View by, full width; desk: in the Layers row; remembered) draws the roots only (the site, its areas, the floors' headings, the libraries, the projects), each name saying what it holds ("Crude Unit · 88 equipment"; when it is too long the name gives way first, to its short form "LRU · 53 equipment" and then cut, the count never), and the rest closes into its parent with a glide. A tap opens all of it (its island, below), and so does Find (below) or Only this. Expanded draws everything, each floor at one size, as small as its tightest few need for all of it to fit with clear space (10 px on a desk, 15 on touch) but never under what its symbol reads at, so up close it reads and from far it is a close-packed band, all there; turning or tilting changes nothing. On the Documents view Collapsed shows the libraries and a tap opens one whole; Expanded opens every folder. Check: `__siteMapNest()` with `?mapdebug=1` gives the mode, how many stand and are closed, and `partial`, the groups showing some but not all of what they hold, which must be empty outside a Find. (Owner, Dec 9: "only shows a couple of exchanger its very deceiving", "i would liike to have a collapsed mode ... then exploded ... and everything is there", "things still dissappear") Where the view lines one thing up behind a nearer one (a ring's side seen edge on, a lower floor under an upper one) the one behind steps back to about half strength, never away, and the nearer one takes the click; the pick, its trace and what you point at are drawn in front of everything. (Owner, Dec 8: "certain angles makes things dissapeaar") A picked group shows all it holds. Pick an area or a type with 2 or more pieces and its branch gathers round it: the pick in the middle, its types on a ring shaped to the screen, each type's pieces in their own slice a fixed step apart (44 map units), documents beside what they belong to; the rest of the site steps back. The camera frames the whole group clear of the map's buttons (Shape, Layers, the Key), the pick card and the phone sheet, and never closer than keeps the pieces about 64 px apart. On a phone the map grows by the sheet's head while something is picked (never taller than the screen less the top bar and the tabs), so a group of 88 stands whole on 320 px. A count on a group's name is what you see: "Exchangers (40)" draws 40. A pick inside the group (a pump) keeps the group and the camera glides to its slice; letting go of the group with nothing picked glides back to the whole site. A Find search kept after a pick does not move the camera; only new words do. A Find whose matches all sit in one area, type or project opens that group the same way, the matches lit ("pumps in crude" draws all 29 pumps), in either mode; clearing Find closes it and nothing stays lit. Intelligence > Graph opens a picked group the same way, framed clear of its card (on a phone, above it). Names on the map slide clear of the panels over it (the Key, the camera pad), measured where they are drawn, transforms included. Check: `__siteMapIsland()` with `?mapdebug=1` gives how many are on, standing and dots. (Owner, Dec 9: "thats not even close to all the equipment ... the counts are big but what its showing is only a couple") A match from Find that folded away hands its ring to the group it sits in, only when that group stands on screen (never to a far-off area). Check: `__siteMap().crowd` with `?mapdebug=1` counts what overlaps, touches or stands closer than that clear space on screen (`overlap`, `touch`, `tight`, and `minGap`, the smallest gap). (Owner, Dec 8: "be extremely mindful of the distance each item it from each other on the graph when things over lap they become very har to click and see. having space brings clarity") On a desk the map takes the panel's whole width: what it lights (Needs you, This week, Gaps, In work, Team) and Find sit in a row above it, Find's results drop down over the map, the list runs under it in two or three columns, and a picked thing's card floats on the map's right edge (names and bubbles keep clear of it). Nothing sits beside the map. In full screen on a desk the list folds to its one line, with Show the list. A phone keeps map, then what it lights, Find and the list, and its pick sheet. (Owner, Dec 6: "youre killing this with the lack of space betweeen things we cant cramp it"; "youre still consuming horizontal space wit that stuff to the right of the graph") Check: `lib/__tests__/graphPalette.test.ts`. (Owner, Dec 5: "everything is the same color so i cant tell whats going on"; Dec 6: "each layer gets its own color ... generic symbols for pumps, for columns, for exchangers ... bubbles ... don't tell me what they are")

## 8. Status, counts and badges

**S1. Status is a small colored dot plus one word in text color.** Color never fills a card, row or pill in a long list: 20 items with one error look calm, and the error stands out. (DfMkz9JB-xC, Df9fWE8hcgI, Dc-4jNbtyJg)

**S2. One status vocabulary with fixed colors everywhere:** green done, amber in progress, red act now. (DfMkz9JB-xC) Settled: on a dense timeline, done steps go one quiet gray so late and open work stands out (the owner's "done things recede"); a status word or dot elsewhere keeps green for done.

**S3. A red number means something waits on this person's decision;** a dot means status. Never both on one row. Plain totals are gray text. (Df5UFrADYCN)

**S4. Counts stop at 99+.** The badge sits on the icon's corner and grows to the left; the icon never moves. Where a number doesn't fit, a dot. (Df5UFrADYCN, DgC6ruhT2NZ)

**S5. One badge component and one set of badge rules everywhere.** (Df5UFrADYCN)

**S6. Opening clears the badge;** read rows go quiet with a ✓. (Df5UFrADYCN)

**S7. Counts never flash 0 while refreshing.** (Df5UFrADYCN)

**S8. What the app read or guessed, not a person, says so until people check it.** A PFD flow map wears two tags wherever it shows (the unit card, the hover card, the check panel, the trace bar on the map): Beta (a gray dot) and Unverified (amber) until every claim on it is checked, then Checked. It sits behind a switch that starts off. With it on, the flow is drawn on the site map itself, on its unit, never in a separate view: the unit's equipment is laid out the way the process runs, joined by the map's own straight link lines in the drawing's stream colors. No two lines ever cross and no line runs through a piece. A unit whose flow cannot be drawn flat (most real units) has the few lines that would cross drawn as two short ends, labelled where the line goes and where it comes from ("to E-101", "from P-101"), as a flow sheet does. Two lines between the same two pieces share one line with an arrowhead each way, never two lines side by side. A pump and its spare sit stacked as one step. The flow is one whole: every open line of the drawing joined to the unit is drawn, those to and from storage, other units and equipment not in the registry too. Each of those ends in a point of its own, named as the drawing names it ("FEED FROM STORAGE", "V-201 · Cooling Water", "E-110 · not in the registry"), and a tap takes you there (a unit with nothing filed yet opens its page). A closed or out-of-service line is drawn dotted in the page's ink, with no arrowhead, and no trace runs it; it is drawn only where it is the one line a piece has, so that piece stands in the picture by what it is tied to. A piece on the drawing with no line read stands where the drawing has it, inside the picture; a spare the drawing doesn't show stands by its pump; a piece the registry has twice stands by the one drawn; a piece not on the drawing stands by the nearest tag of its kind on the flow (V-108 by V-105), and its card says that's a guess, not the drawing. Every piece of the unit stands inside the one picture: nothing in a row of its own, above, below or beside it. (Owner, Dec 10: "i still see a linear path of equipment at the bottom ... you can not pull things out and stick them on the bottom") A picked piece's card says why it stands where it does (no hover on a phone), and the bar says so when nothing runs from it ("Nothing runs from P-101"). (Owner, Dec 10: "i still cant have certain things on its own linear plan ... it all needs to be a whole and if its comin from storage and going to storage or going to another unit the line should show it and there should be a link") A trace runs the flow: from where the flow comes in (from storage, from another unit; else the first pump) along the main line, one trace becoming several where the flow splits, each piece lighting as the trace reaches it; then each separate run in turn, and the bar under the map says where it is tracing from ("Tracing from P-101 and P-101A", "1 of 8: the main line"), with Pause and Run again. Pick a piece and the trace runs from it ("What it feeds, downstream"); pick an end out to storage and it runs what feeds it, back along that end's own stream to the vessel it is drawn off ("Tracing what feeds PRODUCT TO STORAGE", "Where it comes from, upstream"). Where the whole flow is too small to read (a phone), the camera follows the trace close enough to read each tag and shows the whole flow again at the end; once you move the map it stops following. With reduced motion every line shows at once and nothing runs. The layout is worked out off the page's thread and kept, so the page never stalls; while it works, the bar says so with a spinner. The Key folds away while the flow shows. The switch says how many lines are drawn and why the rest are not ("19 closed or out of service, 4 to another unit"), counted the same way the map draws them. A flow whose way the reader guessed (no arrow the whole way) says so in words when it is checked ("the direction is the reader's best guess"). Each claim shows the piece of the drawing it came from at a size you can read: never under twice size, so on a phone it swipes sideways, with a line that says so, rather than shrink to fit. Who can check is said in words ("Engineers, managers, admins and document control check it against the drawing"); everyone else can see it, not change it. (Owner, Dec 9: "i want it on my graph and i want to see the animation of where it traels from the first pump through things splitting", "link lines are fine", "lines that cross over eachother will never work", "separating on diffferent linear path is unacceptable")

## 9. Numbers, tables and charts

**N1. Every number and chart says its unit, scope and time window** ("Hours · per shift · last 14 days"); every change names what it is compared with ("vs last week"). (Dc-4jNbtyJg, DdxNRopKTZo, Del2E8Ah8bi)

**N2. A change in a percentage is in points** ("41%, +2 pts"); a change in a count is in %. (Dc-4jNbtyJg, Del2E8Ah8bi)

**N3. Plus and minus signs only on changes,** never on totals. (DdxNRopKTZo)

**N4. Changes are colored by meaning (good or bad) or kept neutral,** never green just because they are positive. (Dc-4jNbtyJg)

**N5. Number columns use even-width digits, aligned right.** The sorted column is marked (arrow, aria-sort). (Dc-4jNbtyJg, Del2E8Ah8bi)

**N6. One key number per hero, big; the rest small.** Never a row of identical stat cards. Hero numbers rounded to what the decision needs; exact values in tables. (Dc-4jNbtyJg, DdxNRopKTZo, Dd-o8qwRHYh)

**N7. Bars and areas start at 0;** a line may skip 0 only if the chart says so. A headline change is worked out from the values, never made bigger by the axis. (Del2E8Ah8bi)

**N8. One accent series per chart,** others gray and thinner, labeled at their line ends (no legend box). More than 5 series: a table or small charts side by side. (Del2E8Ah8bi)

**N9. Charts are labeled** (axes, units or values) with no gradient fills. (DdxNRopKTZo, Dc-4jNbtyJg)

**N10. Tables show only the columns that matter.** (DdxNRopKTZo)

**N11. No filler:** no placeholder copy, made-up numbers or "Good morning, Name" template greetings. (Dc-4jNbtyJg, DfPJo9UBJ7D)

**N12. Each item shows what changed last** (what, who, when), not a vanity number. (DfMkz9JB-xC)

**N13. A meter leads with the answer.** For anything that can fill up, the big figure is the room left ("6.1 GB left"), then what is used of what, then the bar, then one sentence on what happens at the end. Something with no limit says so ("No size limit") and its bar and sentence are about cost; it never carries a percent or a "left". Every meter on a screen is built in the same order. A limit, a percent or a bar shows only from a reading; an old reading carries its date. (owner, Dec 15, 2026; lesson 107)

**N14. Hours and man-hours are never one number.** Hours are time on the clock; man-hours are people times hours. Where one shows, the other shows beside it, each with its name ("13 hrs · 37 man-hrs"; column heads "Hours" and "Man-hours"): a step, a phase, a total, a craft, on screen and in print. (owner, Dec 17, 2026; lesson 111)

## 10. Lists, search and navigation

**L1. A filtered list says "N of M" with a one-tap Clear.** In document control a hidden filter makes a drawing look missing. (Dd8tUtdhVYZ)

**L2. The sort control names the current order in words** ("Newest first"). (Dd8tUtdhVYZ)

**L3. Coming back to a list restores scroll, filters, sort and selection.** (DcmoHfNJDWO)

**L4. Long lists load the next batch before the bottom.** (DcmoHfNJDWO)

**L5. Search, filter and sort are hidden on an empty list.** (De1Swx4hE8W)

**L6. Long names cut off on one line with "…",** the full name on hover; counts stay visible. (DgC6ruhT2NZ)

**L7. Put things where people's other tools put them** (Outlook, Excel, Explorer on desktop; big phone apps on phones). Settings lives in the account menu, never the bottom bar. At most 5 bottom tabs on a phone. (DcmoHfNJDWO)

**L8. X closes a whole flow; ← goes back one screen.** Tapping the current tab or menu item returns to its top. (DcmoHfNJDWO)

**L9. Notifications and shared links open the exact item** (document, revision, page, comment), even after the sign-in step. (DcmoHfNJDWO) A link that names the wrong library still opens the item where it is filed. A reminder sent again refreshes the unread notice, never adds another, and a list of asks shows each thing once (its asks on one line); a row listed under a group that doesn't hold it says where it is filed ("Filed in Procedures › PSM › …"). (Owner, Dec 9: "those documents arent even in that directory")

**L10. The collapsed side menu keeps** the current-item marker, badges (as dots) and the account; every icon has a tooltip. Search sits at the top with its shortcut printed. (DgC6ruhT2NZ)

**L12. Find on the site map reads a sentence** ("pumps in crude", "drafts changed this week", "checked out to Rosa", "equipment with no documents"), on the device, from the site's own words (its areas, types, statuses, people, libraries, projects). What it understood shows as chips under the box, each one tap to take off; one plain line answers ("12 pumps in Crude."); the matches follow. Focused and empty, it offers a few examples made from the site's own data. A few words alone may be a command ("flatten", "tour", "present", "top view"), shown as one row Enter runs; a question, or a sentence with no match, offers "Ask Intelligence" with the words carried over (never sent by itself). (Owner, Dec 7) Find also guides you to the answer: the camera frames what it matched (with the areas they sit in when there are few), left of the results on a desk, and goes back when you clear it unless you moved it; the matches get a ring and stay at full strength, the way down from the site to them a step back, everything else far back, and only their bubbles stay. Matches off the screen show as "N more" at the edge, each a button that frames them all. Under the box, Narrow offers a few chips with counts that split what it matched (by area, type, kind or status), each one tap to add to the sentence. One match: Enter goes straight to it. Picking a result keeps the search: the box shows "N found", which (or Esc) brings the results back. (Owner, Dec 8: "make the experience of using better than anyones so people dont get lost when searching for things ... guiding your way through that filter searching narrowing")

**L11. Trees:** a fixed indent per level, a chevron that turns (the icon doesn't swap), full keyboard (arrows, Home, End, type-ahead), one Tab stop, `role="tree"`. Big branches load in place with skeleton rows. (DejRN2Oh3p0)

**L12. Every drag has a way to do it without dragging** ("Move to…"). While dragging: the source dimmed, a ghost with the name, an insertion line, the result shown after the drop. (DejRN2Oh3p0)

**L13. Every search box uses the one matcher.** A tag is found however it is typed: v4, v 4 and V-04 all find V-4, and none of them finds V-41 or "REV 4". No screen filters with its own `includes`; lists call `listFilter`, pickers `pickBest`, database searches `orTyped` (`lib/fuzzySearch.ts`, `lib/orFilter.ts`). Check: type a tag without its dash into each kind of box. (owner, Dec 17, 2026; lesson 109)

## 11. Loading, empty and saving

**E1. Never a blank screen.** Every data view has a loading state (skeleton in the shape of what is coming), an empty state and an error state. (DdxNRopKTZo, DcmoHfNJDWO)

**E2. An empty state says what will appear here,** with an example, and offers one create button. Never just "No data". (De1Swx4hE8W)

**E3. Drafts save themselves:** Back or refresh loses nothing. Drafts belong to the signed-in person and are cleared at sign-out (plant PCs are shared). (DcmoHfNJDWO, DgDnREtkizp)

**E4. A blocked feature stays visible but off,** with the reason and a one-tap fix. Never a dead end. (DewJMeuBL_s)

## 12. Dialogs, confirms and warnings

**D1. A confirm reads "<Verb> <n> <things>?", then the consequence ("You can't undo this."), then a "<Verb>" button.** Never OK or Yes, never the browser's own box. Check: no `window.confirm` in the app. (Del7XTgsuwI, DdxNRopKTZo)

**D2. The page behind a blocking dialog is dimmed** so only the dialog reads. (Del7XTgsuwI)

**D3. Warnings sit in the content next to what they are about:** sentence case, no "!", the item named, a fix button right there. No bright banners across the top. (Del7XTgsuwI)

**D4. Shadows only on things that float** (menus, popovers, dialogs, toasts); panels on a page use a thin border. Settled: the sign-in card floats over the drawing, so it may cast one. (Dc-4jNbtyJg, DdxddtWBsl_, DfmTDE1B6uX)

**D5. A dialog's main button never scrolls away.** The one accent button sits in the dialog's footer, in view at every size, and it is the next job for the state the thing is in (for a work package, the one rule in `lib/packageNext.ts`). The body scrolls under it; nothing in the body is dressed like it, and a second form opens as its own sheet on top, never as a panel further down. Check: open it at 320 px in each state; the accent button is on screen without scrolling, and there is one. (the owner, Dec 18: "you scroll and find out that the button you really wanted was hiding")

**D6. A tool you type in keeps what you read beside it, and leaving it never loses your place.** What the job needs to be read while typing (the work order, drawings, materials, past jobs) sits in the same dialog, read only, with no accent button: a column on a wide screen, one pinned row that opens a sheet on a narrow one. A document opens on top and closes back to the same scroll, words and cursor. A click on the dimmed edge does not close a dialog that takes typing. Every way out leaves a way back (the address holds what is open, and a "Back to ..." chip waits on the other page), and typing that was not saved is kept on the device and put back with a line that says so. Check: type half an entry, open a document and close it, leave through each door and come back, reload; the words are still there each time. (the owner, Dec 18: "my place is lost and I have to do it 100 more times")

## 13. Steps and wizards

**W1. Long forms split into named steps by topic** (about 3 fields each), one progress style plus "Step n of N": done ✓, current accent, later ones gray. (DgDnREtkizp, Del7XTgsuwI)

**W2. Every step change saves;** Back and refresh keep the data and the step. (DgDnREtkizp, De1Swx4hE8W)

**W3. Back on the left and Next on the right, same place on every step;** Skip fixed in one corner with "n of N". (DgDnREtkizp, De1Swx4hE8W)

**W4. The last step reviews every answer with an Edit link back.** (DgDnREtkizp)

**W5. The next step repeats the key input with a way back to change it** ("We sent a code to x · Change"). Anything that expires shows a countdown and a way to recover ("Resend code"). (DeefFnvTwrm)

**W6. Say how long it takes** ("6 steps, about 3 min"). (DfaHwqVu06h)

**W7. Between steps something stays still** (card, stepper) and only the content changes. Forward comes in from the right; Back leaves to the right; side-by-side flows replace each other instead of stacking. (DeefFnvTwrm, DfFL1glpnYi)

**W8. At most one question before the person gets value.** First run is a checklist on the real home page with progress, not a tour; at most one tip at a time. (De1Swx4hE8W)

## 14. Motion

**M1. Taps answer within 100 ms; interface motion ends within 300 ms.** Decoration (the sign-in drawing) may run longer, but nothing waits on it. Motion of data on the site map (a view change, a fly-to) follows M6. (DdxddtWBsl_, Dd8tUtdhVYZ, DeefFnvTwrm)

**M2. No entrance animation or splash delays the first usable field.** (DauPSfKIycn, Ddg450QpmE2, DfFL1glpnYi, DfaHwqVu06h)

**M3. Motion is optional:** without support it is an instant swap, nothing waits on it, and reduced motion is respected. (Dd8tUtdhVYZ)

**M4. View-transition names are unique on a page;** a duplicate cancels the whole transition. (Dd8tUtdhVYZ)

**M5. Sheets and dialogs grow from the button that opened them and shrink back into it;** with reduced motion, a fade. (DfaHwqVu06h, Dd8tUtdhVYZ)

**M6. Map motion is timed, calm and never in the way.** Feedback to the pointer (hover, press, pick) ends within 250 ms. Data transitions (a view change, things folding in or growing out, the camera flying) take 600 to 1,000 ms, slow in and slow out, never block input and can always be interrupted. Data motion that starts by itself ends within 4.5 s; idle motion (a slow turn) can be paused (Pause, which stays paused until Play); a turn that starts by itself never goes faster than 6° a second. Motion a person starts lasts as long as what they started: the flow into a picked thing runs while it stays picked, and a tour moves to the next stop every 3.6 s until the list ends or they stop it (the stop button, Esc, or any touch on the map). A light running along a branch may draw a short tail (three dots, each fainter), never a long trail. Never spring, overshoot, scale from 0, twinkle, bloom or camera roll. What's lit may wear a still, soft glow in its own color on the night map (dark mode, or the night map someone turned on), never pulsing; on a light page it gets a crisp ring in its color instead, never a glow (lesson 80). A person's drag turns the map any way with no stop on any axis: round and round, over the top and under the ground and back. The camera's up follows the tilt, so going over the top never snaps or rolls, and upside down a drag to the right still moves the map right. Flying to a thing, Whole site and a double-click on empty space bring it back upright, the short way. On touch, two fingers slide and pinch dives in, as right-drag and scroll do. With reduced motion, an instant swap (M3), and no lights, flow or tails. (Owner, Dec 5 and Dec 6)

**M7. Every map motion means something,** and only that:

- glide: the same thing, in a new place;
- shrink into the parent: it lives in that, or its layer is off;
- grow out: it comes from there;
- build by level: how the site is put together;
- the rest steps back: what you are looking at;
- lift and ring: what you picked;
- pulse down: where it lives;
- ripple in order: what needs you;
- a light runs down from the site to a place, then a face lands there: someone on your team worked there;
- dots flow along the links into what you picked: what it is tied to and what it sits in;
- fly from one to the next (Tour, Present): the list, one at a time;
- fly in from a loose cloud, a level at a time (first open only): the site taking its shape;
- glide into another shape (Tower, Flat, Ball, Vase), or Pull apart (any shape, each area moved out like a slice for more room): the same site, arranged another way; the floors come back once the points land. The Ball is a ball: a faint round edge, each floor a band round it with a line between floors and between areas, no flat plates and no wedges under it (owner, Dec 8: "this is not a ball", "its different shape should have an exploded view like a toggle to give more space");
- the rest all but gone (Only this): you asked to see one branch;
- slow turn: it is 3D. Play is a switch, on when the map opens: the map keeps turning until Pause. Using it holds the turn (the pointer on a thing or a line, a pick, a Find trace, a drag, a scroll, a flight) and it picks up again by itself, easing in, a moment after you let go; nothing but Pause turns Play off, and the button shows the switch (Pause while Play is on), not whether the map moves this instant (owner, Dec 8: "pause and playy button does nothing", then "the default should be play. any time i click play it just turns off on its own");
- close into its group, or open out of it (Collapsed, Expanded, a tap on a root): the group is shut or all there, never part of it; nothing folds because it is crowded, and nothing leaves the map without its group saying what it holds;
- gather round the pick: these are what it holds, all of them;
- names hold still while you turn or pinch: the names that are up stay, new ones wait until you stop, and only the pick's name comes in (owner, Dec 9: "things still dissappear");
- the camera frames what Find matched, the way down from the site draws in a level at a time: where your answer is and how to get there.

A motion with none of these meanings is not added. (Owner, Dec 5)

Pointing never makes the map flicker. Passing over the map changes only the point under the pointer (a ring, a little bigger) and its card; nothing else steps back, no names move, no line lights. The point you're on stays yours while the pointer is on it or within 10 px of it; leaving it lets go 160 ms later, so crossing to a neighbour keeps the card. The card sits beside the point, not the pointer, holds still while the pointer moves on it, and goes on the side away from what it hangs on unless there's no room there. Its branch lights once the pointer has rested 220 ms; a line answers only after the pointer rests on it 380 ms; the list follows after 260 ms. The turn holds while the pointer is on a thing or a line, so nothing slides out from under it. (Owner, Dec 6: "the things flicker really bad on mouse over")

## 15. Spacing and shape

**SP1. Every gap comes from the 4 px scale** (4, 8, 12, 16, 24, 32, 48); no one-off values. Settled: the golden 8 / 13 / 21 / 34 set is off the grid and not used. (DW87CGQDKbY, DdxddtWBsl_, DfmTDE1B6uX, Df-drL4jt7Z)

**SP2. Gaps inside a group are smaller than gaps between groups.** (DW87CGQDKbY, Df-drL4jt7Z)

**SP3. One radius family by size** (6 small parts, 8 controls, 12 panels). Nested corners: outer = inner + padding; the inner corner is never rounder. (Dc-4jNbtyJg, DdxddtWBsl_, DfmTDE1B6uX)

**SP4. Two-column pages: content on the wide side, controls on the narrow side.** (DW87CGQDKbY)

**SP5. On phones, a desktop side panel stacks above as a short band;** fields and their order stay the same. (C5Ih77VOcm2)

**SP6. No hole beside a tall card.** Where two columns sit side by side, the short side is filled to the tall side's foot with the next thing the reader would want; with nothing to add, the short card stands as tall as its neighbor. Bring up no more than the room takes: when the short side is already near the tall side's height, nothing comes up and it only grows to the foot. What comes under the row starts right after it. A piece that loads late never pushes the page: the row's height is kept from the last visit and held while the reads land. One column (a phone, a narrow window) keeps its order. Check: on Home with nothing in the inbox, at 1440 and wider, the left column's foot and the Ask card's foot are level and the site map starts 32 px under them; with one thing needing you at 1350 the Ask card is no taller than what is in it; `lib/__tests__/besideAsk.test.ts`. (Owner, Dec 15: "the wasted blank space with no notifications in place")

## 16. Permissions, sign-in and trust

**P1. Ask for camera, photos, notifications or location only when the person starts the thing that needs it.** Our own short card first ("Not now" / "Turn on"), then the system prompt; confirm in place ("✓ Notifications on"). One ask at a time. (DewJMeuBL_s, DcmoHfNJDWO)

**P2. After sign-in, land on the work and where the person left off.** (Ddg450QpmE2)

**P3. Passwords only on our own pages;** never block password managers. (DauPSfKIycn, DeefFnvTwrm)

**P4. Pages before sign-in show sample data only,** never real plant data. (DeefFnvTwrm)

## 17. How we work

**PR1. This file and `app/globals.css` are the design system;** they must agree. (DdxNRopKTZo, DfmTDE1B6uX)

**PR2. Fix interface problems worst first.** (DdxNRopKTZo)

**PR3. Check every change at 320 px wide (and 375), on a touch screen, and sideways.** (Deq_kvJBI3g, C5Ih77VOcm2)

**PR4. Decide what shows by what people actually use,** not by what was built. (DfreUkyBNQg)

---

## 18. Calm and focused (not boring)

From two posts the owner sent: `DfW8B7oIFoJ` (a buy box rebuilt in four fixes: color, spacing, text sizes, shorter text, with every link and button kept) and `Dft07xmDJkm` (fixing boring design: contrast for focus, a lead color, a simple layout, not playing it safe, room to breathe).

**B1. One focal point per screen.** The one thing the screen is for (the answer, the key number, the list to act on) is the biggest and heaviest; everything else steps back. Two things at the same weight means one of them gets smaller. Check: squint at the screenshot; one thing stands out. (Dft07xmDJkm, DfW8B7oIFoJ)

**B2. Nothing else pulls the eye.** Besides the one accent button, the current tab or menu item and links, color appears only where something needs the person (a status dot, a red count, a real warning). No colored labels, headings or notes for decoration. (DfW8B7oIFoJ: "everything pulls your eye", one button stands out)

**B3. Space splits the groups; each group stays tight.** Groups are 24 to 32 px apart; things inside a group 4 to 8 px. A short list (up to about 8 rows) or a list of facts has no line under every row: space does the job. Long tables keep their row lines. No box inside a box. Check: no ruled line between rows of a short list. (DfW8B7oIFoJ, Dft07xmDJkm)

**B4. Three text sizes per screen,** plus the hero number when the screen has one: a title size, one reading size and one detail size. The text people read (sentences, row titles in lists and cards) is 16 px; dense tables use 14 px for their cells; details (dates, who, counts) one size smaller. Skip the in-between sizes. (DfW8B7oIFoJ: five sizes become three, body text bigger)

**B5. Same information, fewer words.** Cut what repeats; label on the left, value on the right; where a reason or a source is useful but not needed to act, it moves behind a "Why?" tip (`HelpTooltip`). Who did something shows as a small avatar, not their email on every line. Check: no sentence on a row repeats on every row. (DfW8B7oIFoJ: "Fastest delivery" became "Paid fast delivery")

**B6. Every link and button stays.** Calmer never means fewer functions: an action moves (into a menu, behind a tip) but is never dropped. (DfW8B7oIFoJ)

**B7. Zeros that aren't the news stay quiet.** A row of "0 0 0" says nothing; say it once in words ("Nothing filed yet"). A zero that is the news (no overdue steps on a running job) stays. (Dft07xmDJkm)

**B8. Histories read as a timeline:** newest first, grouped by day, a dot and a word for what happened, who as an avatar. `components/ui/Timeline.tsx`. (Dft07xmDJkm)

**B9. A form that isn't the screen's main job opens from one button** ("Add a job"), instead of sitting open under every list. (Dft07xmDJkm)

**B10. Real pictures where the data has them** (equipment photos, document thumbnails), never stock art or decoration (C6). (Dft07xmDJkm)

## 19. Fewer choices (Hick's law)

From two reels the owner sent: `Derh6MRlvot` (Hick's law: the more choices, the longer people take to decide, and that's when they leave; five rules) and `DgI9usSyEJG` (a sign-in page cut down: no tabs, the single sign-on buttons first, the email form turned into a button, no filler text, real artwork, everything moved down within thumb reach, privacy and terms at the bottom, a "Last used" badge).

**H1. Every screen has one obvious main action.** (Derh6MRlvot)

**H2. The main button looks more important than everything around it.** (Derh6MRlvot; A1)

**H3. Advanced options stay hidden until someone needs them** (behind More, a ⋯ menu or a "Show" fold). (Derh6MRlvot)

**H4. Never two buttons that look equally important.** One leads; the others are quieter. On sign-in, Microsoft leads and "Continue with email" is a quiet button that opens the form; the door this device used last leads instead and says "Last used". (Derh6MRlvot, DgI9usSyEJG)

**H5. An option that isn't relevant yet isn't shown yet.** A project with no schedule keeps Shift, Work, Reports and Close-out under More until the schedule is in. (Derh6MRlvot)

**H6. How it's built (the owner, Dec 11: "overload overload overload").** Use the shared pieces, never a one-off:
- a form opened from one button: `components/ui/FormSheet` (a sheet from the bottom on a phone, a window on the desk; one Done);
- a part's or an item's less-used actions: `components/ui/MoreMenu` (⋯), an action sheet with big rows on a phone;
- filters: `components/ui/FilterSheet`, one Filter button that shows how many are on, with Clear;
- a tab made of big parts (Plan: Overview, Scope, Tasks, Needs): one part at a time behind a switcher (`lib/planView.ts`); a button that needs another part opens it first;
- on a phone, fold what is empty or repeated behind a line that counts it ("Show the 9 empty hours", "32 names from 7 companies") with CSS (`max-sm:hidden`), so the desk keeps it open.
Measure on a 375 phone before and after: buttons on the first screen, fields open, screens of scroll. Nothing is dropped, only moved (B6).

## Ideas (optional, use where they fit)

Layout and hierarchy
- Context panel narrow, task wide (about 40/60) on detail pages. (C5Ih77VOcm2, DW87CGQDKbY, Df-drL4jt7Z)
- Main action pinned to the bottom of the narrow column on wide screens. (Df-drL4jt7Z)
- A count beside every list title. (Dd8tUtdhVYZ, De1Swx4hE8W)
- A list summary line with only the urgent part in red ("12 waiting · 1 past needed-by"). (Deq_kvJBI3g)
- Number tiles always carry context under the number ("2 of 6 units", "on $1.2M budget"). (Deq_kvJBI3g)
- A spec line in small caps over a title ("PUMP · CENTRIFUGAL | 150 GPM"); a tiny label over a value ("DUE / Nov 30"). (Dd-o8qwRHYh)
- The consequence inside the main button ("Issue Rev C · notifies 6 people"). (Dd-o8qwRHYh)
- Dot leaders to right-aligned times in schedules and procedures; hold points and permit conditions styled apart from steps. (Dd-o8qwRHYh)
- A "Next up" card on Home: label, item, person, time, status. A day list with an overflow line ("3 more after 10:30"). (DfPJo9UBJ7D)
- Always-visible page name or breadcrumb, since an installed app has no address bar. (DgC6ruhT2NZ)
- A mono breadcrumb above trees and viewers with the current part in accent. (DejRN2Oh3p0)
- Nav ordered by the work cycle; a "Your turnarounds" group with open counts. (DgC6ruhT2NZ)

Numbers and charts
- A sparkline beside the hero number instead of a badge. (Dc-4jNbtyJg)
- 7d / 30d / 90d presets on time charts. (Dc-4jNbtyJg)
- The reason for a spike written on the chart (one accent point and a short note). (Del2E8Ah8bi)
- A value label on the one highlighted bar only. (Del2E8Ah8bi)
- A sparkline per table row. (Del2E8Ah8bi)
- A number that changes rolls to its new value (CountUp). (Df5UFrADYCN)

Lists and actions
- A sticky bulk bar with a count ("2 selected · Approve selected"). (Deq_kvJBI3g)
- "/" focuses a list's search, with the hint printed in the box. (DfMkz9JB-xC)
- Relative times with the exact timestamp on hover (audit). (DfMkz9JB-xC)
- ⋯ shows on hover on desktop, always on touch. (DfMkz9JB-xC)
- Keyboard shortcuts printed beside actions. (DfreUkyBNQg)
- Rows slide to their new place on sort, filter and delete. (Dd8tUtdhVYZ)
- Size chips on closed folders ("1,284 items"); a status chip while a folder loads. (DejRN2Oh3p0)
- Read rows muted with a ✓, unread bright with a dot; tint the one row that has a badge. (Df5UFrADYCN)
- Edit-mode header "Cancel · Editing · Done" for markup. (DfreUkyBNQg)
- Rare tools as a 4-per-row grid in a bottom sheet with a grab bar. (DfreUkyBNQg)

Forms and flows
- Starter suggestions above an empty Ask box, with plant examples. (Deh4XHEqzX_)
- Scope chips inside the composer ("This project" / "All libraries"). (Deh4XHEqzX_)
- A mic for dictating field notes. (Deh4XHEqzX_)
- Format long IDs while typing; keep the focused field above the keyboard. (Deq_kvJBI3g)
- A leading icon in email, tag, document-number and date fields. (DauPSfKIycn, DgDnREtkizp)
- A segmented switch that swaps a two-mode form in place (Report / Meeting, Upload / Link). (Ddg450QpmE2)
- Several inputs end in one success mark ("12 files uploaded ✓"). (DeefFnvTwrm)
- Scan to fill: a nameplate, title block or permit photo fills the form. (DewJMeuBL_s)
- A one-line hint after about 10 seconds of no input on a step. (DeefFnvTwrm)
- "You can change it later." under first-run choices. (De1Swx4hE8W)
- A checklist task opens as a bottom sheet over the list ("task 2 of 3"). (De1Swx4hE8W)

Motion
- The tapped row grows into the page header. (Dd8tUtdhVYZ)
- A dialog grows from its button and returns to it. (Dd8tUtdhVYZ, DfaHwqVu06h)
- Things enter from the side they belong to (drawers, inline add rows). (DauPSfKIycn)
- Actions appear in reading order about 100 ms apart. (DfFL1glpnYi)
- Sliding current-item marker in the side menu. (DgC6ruhT2NZ)

Color and brand
- Brand expression only at the door (sign-in, shared and verify pages); work screens stay neutral. (C5Ih77VOcm2)
- Pick an accent far from the base hues. (DfIaULMIRC-)
- Neutrals tinted about 4% toward the brand hue. (Df9fWE8hcgI)
- A faint top-lit surface (lightness only) on dialogs and the sign-in card. (DdxddtWBsl_)
- Only the finished state tinted ("Done"); other states neutral. (DfmTDE1B6uX)
- Take the type cue from a physical object of the trade (nameplates, title blocks, plant signs). (DfPJo9UBJ7D)

Reviewing
- Blur test: squint at a screen; it should read as three calm areas, not confetti. (Df9fWE8hcgI)
- Eye-path test: number the three things to see first and check the weights. (DdxddtWBsl_)
- Write a screen's decisions (main action, columns, states) before building it. (DdxNRopKTZo, DfMkz9JB-xC)
- Show a measured before and after for each change ("keys typed 30 → 7"). (Del7XTgsuwI)
- Review screens on a real phone, one hand, outdoors, with gloves. (C5Ih77VOcm2)
- Change familiar navigation gradually, with a "what moved" note. (DcmoHfNJDWO)
- Touch targets of 56 px for the main field-work buttons (44 is the floor). (DdxddtWBsl_)
- About 70% dim behind blocking dialogs. (Del7XTgsuwI)

## Not for us

- Mascots, characters, avatar faces, lightning and bubble effects: they make a work tool look like a game. (DauPSfKIycn, DeefFnvTwrm, Ddg450QpmE2, DfaHwqVu06h)
- Splash screens of 3 to 7 seconds, "wait for the form" animations, a swipe-up gate before sign-in: they delay the work. (DauPSfKIycn, Ddg450QpmE2, DfFL1glpnYi, DfaHwqVu06h)
- Facebook, Google and Apple sign-in: accounts are paid workspace seats, not social logins. (DfFL1glpnYi, Ddg450QpmE2)
- Glass, starfield and gradient side menus, dock-style magnifying icons, "Go Pro" upsell cards. (DgC6ruhT2NZ)
- Huge overlapping display type on data screens, and removing persistent navigation. Kept for the sign-in page only. (Dd-o8qwRHYh)
- Optimistic updates on controlled records (approve, sign, issue, transmit): the audit trail needs the server's answer first. (DcmoHfNJDWO)
- Drafts in plain browser storage shared by everyone on a plant PC. (DgDnREtkizp)
- The golden spacing set 8 / 13 / 21 / 34: off the 4 px grid. (DW87CGQDKbY)
- Theme changes that take 600 ms: over the 300 ms limit. (Dd8tUtdhVYZ)

## Where the app stands (checked Nov 24, 2026)

Checked on every page of the app (35 screens, test data) on a phone 375 px wide and turned sideways:
- F1: every field is 16 px, upright and sideways. Passes.
- T2: no page is wider than the screen. Passes.
- TY3: no text under 12 px. Passes.
- F2: every field and control has a name. Passes.
- T1: every tap target is 44 px on touch (down from 192 under 44, then 42). The crawl's only two left are hidden file inputs whose visible button is the target. The Costs sub-tabs (budget cards, invoice and change-order menus) were crawled too: none under 44.
- C3 / F4: text tokens pass 4.5:1 and the field edge passes 3:1 in both themes and for any workspace color (tested in `lib/__tests__/brandColors.test.ts`).
- D1: no browser confirm boxes are left (`window.confirm` only remains as the fallback inside `DialogProvider`).
- F8: every password and key field has a Show button.

Known gaps, not yet fixed:
- None from this check.
- Fixed since the last check: status colors on the dark document viewer (`--on-dark-*`, C5), timeline and calendar bar colors (`--shift-*`, `--viz-cat-*`, C5, C3), and add rows with only a screen-reader name (costs, quality and materials now add through `InlineAddRow`, with a visible name over each box; intake's form has a visible name on each field, F2).
