# Design system

The desktop app gets its controls from a small kit in `src/components/ui/`
and a few settings and sidebar primitives. If the kit already has the thing a
screen needs, the screen uses the kit. Copying a kit element's classes by hand
is how the app ended up with side panel headers in three sizes and status
pills in several shades of green, so guard tests now fail on the copies we
have seen most often.

## Which primitive to use

Every clickable action is a `Button` from `ui/button.tsx`. Pick a `variant`
(`default`, `secondary`, `outline`, `ghost`, `ghostPrimary`, `destructive`,
`link`) and a `size` (`default`, `xs`, `sm`, `compact`, `lg`, `icon`,
`icon-compact`). The button sizes the icons inside it, so those icons need no
size class. In dark mode an `outline` button has a faint fill, so it doesn't
show up as a black block on a dialog or a card. `compact` is a 1.75rem button with 0.75rem text and 0.625rem side
padding for dense rows such as the approval strip, and `icon-compact` is the
matching 1.75rem square icon button.

A button that opens a file chooser is a `FilePickerButton` from
`ui/file-picker-button.tsx`. It draws a small outline button with your `icon`
and `label`, keeps the file input hidden, and calls `onFile` with the file
picked. It clears the input after each pick, so choosing the same file again
still works. `busy` disables it, `size="xs"` fits it into a row of extra small
buttons, `inputLabel` names the hidden input, and `testId` goes on the button,
with `<testId>-input` on the input.

Status pills and counts are a `Badge` from `ui/badge.tsx`. The variant sets
the tone: `success`, `warning`, `destructive` and `info` for state, `muted`
for neutral labels and counts (its text is `foreground/60`, which keeps 4.5:1
on the grey fill even at 10px), `primaryGhost` for an accent label such as
"Recommended", `comment` for a label in the comment colours (the "New"
badge on a comment that just arrived). The older neutral styles (`outline`, `quiet`, `secondary`,
`default`) are still there. `size="sm"` is the compact 10px pill for dense
rows, and a badge with an icon in it also needs `gap-1`. `size="count"` is
the small number bubble pinned to the top right corner of an icon button (the
button needs `relative`). With `asChild` the badge styles its child instead of
a `span`, so a clickable or removable tag is a `<Badge asChild><button>` and a
count that screen readers announce is a `<Badge asChild size="count"><output>`. A count inside a primary button is `variant="onPrimary"`.
A count on a tab is `TabCount` from `ui/tabs.tsx`. It uses
`variant="countTint"`: the accent tint in light mode and a dark grey fill in
dark mode, and on the chosen tab a dark bubble with light text. A
`SegmentedControl` option takes `count` and draws the same `TabCount`, so never
write the number into the label. Tabs in a panel that can get narrow are `FittedTabs`
from `ui/fitted-tabs.tsx`: while every tab fits, the tabs share the row
equally; when one would be cut off, each tab keeps its natural width and the
strip scrolls sideways with faded edges, like the settings tabs
(`TabsList scrollable`). A count beside
a sidebar section title is `SidebarCount`, which keeps the accent tint
(`primaryGhost`) in both themes. Never give a badge `text-primary` when a
variant changes its colour: the unlayered `.text-primary` rules in
`globals.css` win over any Tailwind variant.
A tag that names a kind, such as a document language, is `variant="tag"` with
`style={tagStyle(color)}`. The colours are the nine pastels in `TAG_COLORS`
(red, orange, yellow, green, cyan, blue, violet, pink, white). Both themes
tint: light mode lays a half-strength wash of the pastel under a deep ink of
the same hue, and dark mode a 16% wash under the pastel itself. A language
uses `LanguageTag` from `ui/language-tag.tsx`, which keeps one colour per
language (LaTeX blue, Typst orange, Markdown green, Quarto violet, BibTeX
pink) everywhere it appears. Languages that show side by side never share a
hue family, so blue and cyan never sit together.
If a component keeps a map from its own states to a tone, map to
`BadgeVariant` names, not colour classes.

A setting that is a number on a scale, like the app font size, zoom, the
editor and terminal font sizes, a text size, the tab size, the cursor width or
the Typst formatter's line width and indent, is a `TickSlider` from
`ui/tick-slider.tsx`: a thin accent track over labelled ticks, with the current
value printed beside it. It saves
once, when the thumb is let go or an arrow key moves it, and snaps to its `step`
(half a pixel for font sizes, 5% for zoom, 10 columns for the line width). A
size that can also follow another setting (Visual mode's Match editor) gets its
own switch card above the slider's card, and the slider is disabled while the
switch is on. A choice between two or three words, like the cursor height, is a
`SegmentedControl`, not a select.

A score out of five, like a model's speed or accuracy, is `RatingBars` from
`ui/rating-bars.tsx`: short bars whose filled part is green at 4 or 5, amber
at 3 and red below, with the score in its `aria-label`.

A pill you press is a `Chip` from `ui/chip.tsx`, such as an intent in the PDF
annotation composer. It tints on hover and focus, which a
`Badge` doesn't. Pass `pressed` to make it a toggle. It sets `aria-pressed`
and turns the primary tint on, and a check mark inside shows the state without
colour. A chip that just runs something leaves `pressed` out.

A box you tick is a `Checkbox` from `ui/checkbox.tsx`. It is round, like every
other check in the app: an outlined circle, filled with the primary colour and
a small bold tick once checked. Pass `checked="indeterminate"` when it stands
for a list with only some items ticked, and it shows a dash instead of the
tick. A check that only shows a state, with nothing
to press, is a `CheckBadge` from `ui/check-badge.tsx`. It is always green,
whether it marks the chosen engine or an installed pack, so a screen never
shows ticks in two colours. The chosen card also gets `SELECTED_BORDER`.

A small set of controls floating over content, such as the zoom controls on an
image or the app zoom level, is a `FloatingBar` from `ui/floating-bar.tsx`: a
rounded pill with the toolbar role, made of frosted glass (`GLASS_PANEL` from
`lib/utils`) so the content underneath shows through, blurred, in both themes. The caller places it and gives it an
`aria-label`; its buttons are `rounded-full` `TooltipIconButton`s.

A small window that floats over the desktop, like quick capture, is painted
with `WINDOW_GLASS` from `lib/utils`. The window itself does the blur: it is
created transparent and given the system's frosted material by `frost_window`
on macOS and Windows. `WINDOW_GLASS` only tints it.
On Linux, and on Windows before Windows 11 22H2, there is no blur and the app
surface stays solid. `window_frost.rs` tells the page when Windows has none.

Zoom controls are a `ZoomBar` from `ui/zoom-bar.tsx`: a `FloatingBar` with a
minus button, the level as a percentage, a plus button and a reset. `value` is
the level as a fraction, kept between `min` and `max`. The bar calls
`onStep(-1)`, `onStep(1)` and `onReset`. The reset shows `resetLabel` as text,
or uses it as the tooltip when you pass `resetIcon`. Button labels come in
through `labels`, because the bar has no strings of its own. `size="sm"` makes
the level text smaller, as in the image viewer; the app zoom bar uses the
default.

A panel that slides in over a preview from its left or right edge, such as
the PDF outline or the annotation list, is a `FloatingSidePanel` from
`ui/floating-side-panel.tsx`. It brings the frosted card, the header with a
title in the explorer's small capitals and a close button, and a body that
scrolls. Give it `open`, `side`, `title`, `closeLabel` and `onClose`.
`headerActions` sit before the close button. `ariaLabel` names the panel when
the title alone is not enough. `width` is a CSS length and defaults to
`19rem`, and the panel never grows wider than its container. A closed panel
slides off towards its own edge and turns `inert`, so focus and clicks skip
it, and a panel that mounts open slides in from that edge. Keep it mounted and
switch `open`, so it can slide out too. Its parent needs `relative`. `bodyClassName` changes the body padding.
`toolbar` holds rows that sit between the header and the body and never scroll,
such as the PDF review's scope, counts and batch actions. `footer` holds actions
that stay below the body while the body scrolls. Pass
`docked` when the panel must never hide what it describes, as the PDF review's
change list does: it then sits beside the content as a full-height column with
a border on its inner edge, fills the resizable dock it is given, pushes the
content over instead of covering it, and leaves the layout when closed. To show an item in the body, scroll the
`[data-side-panel-body]` element yourself. Don't call `scrollIntoView`: it also scrolls the clipped parent,
and that drags a closed panel back into view.

A file or folder icon is a `FileIcon` or `FolderIcon` from
`files/fileIcon.tsx`, and a type badge (`TEX`, `PDF`) is a `FileBadge` from the
same file. Related kinds share a colour token (`--color-file-source`,
`--color-file-prose`, `--color-file-pdf` and so on in `globals.css`, each mapped
to one of the `--chart-*` colours and used as `text-file-*`), and the icon's
body takes a light tint of it. Unknown files are grey. Add a new extension to
the kind it belongs to rather than giving it a colour of its own. Pass the
file's path as `name` where you have it: a slide deck is an `index.tsx` under
`slides/`, and only its path says so. The project tree shows badges instead of
icons when the `fileMarkers` setting asks for them.

Labels that need their own colour, not a state tone, take a `Tone` from
`ui/tones.ts`. Item kinds and tags use it today. Each tone has `icon`, `text`,
`tint`, `hover` and `dot` classes with the light and dark shades built in.
`KIND_TONES` maps note and file kinds onto them. `nameTone(name)` hashes a
name into one of the coloured tones, so the same name always gets the same
colour. Notes goes through `tagTone`, which ignores case and a leading `#`.

A view or pane whose code loads on demand shows an `OpeningIndicator` from
`ui/opening-indicator.tsx` while it loads. It shows nothing for the first
150 ms, so fast loads don't flash. Only Notes, a whole workspace of its own,
shows the start-up splash's quill filling up in the colours of the app icon,
with "Initializing Oleafly Notes…" under it, using the splash's classes from
`styles/splash.css`. Everything else shows a `Spinner`. With a `surface` it
covers the window above every page and dialog, for the `loading` of a
`mountOnFirstOpen` surface; `surface` picks the label from `common.opening`.
Without one it fills the pane it sits in, for a `Suspense` fallback inside a
pane, a sidebar panel or a Settings page. Small inline pieces keep
`fallback={null}`.

Anything that spins while work is running is a `Spinner` from
`ui/spinner.tsx`. It takes `size` (`xs`, `sm`, `md`, `lg`, `xl`), stops
spinning under reduced motion, and stays hidden from screen readers unless you
give it an `aria-label`. Inside a `Button`, the button picks the size.

For a panel with nothing to show, `ui/empty.tsx` has three states.
`EmptyState` centres an icon, a title, a description and any actions.
`LoadingState` is a spinner and a label inside an `output`, so screen readers
announce it. `ErrorState` is an alert with a message and room for a retry
button. All three take `size="compact"` for sidebars and cards. The same file
has `EmptyIntro`, the eyebrow, heading and body that the research tools show
before the first search, and the older `Empty`, `EmptyMedia`, `EmptyTitle` and
`EmptyDescription` pieces for large empty pages.

Empty states don't use icons. They show a drawing from `EmptyArt` in
`ui/empty-art.tsx`, passed as the `icon` of `EmptyState` (or the `art` of
`PanelState` in the editor sidebar). Each `name` is one scene: `settings`,
`dictionary`, `snippets`, `skills`, `servers`, `packs`, `languages`, `logs`,
`commands`, `templates`, `projects`, `search`, `noMatches` (global search),
`shortcuts` (importing keys from VS Code),
`chats` (chat history), `outline`, `recycleBin` and `gitAccounts`, plus the
larger `file` (no file open), `compileLog` (the empty compile log),
`annotations`, `logCleared` (app logs), `usage` (the usage report) and `share`
scenes. `file` and `compileLog` share `FannedPages`, the same
three fanned pages, so the editor and the log pane line up side by side. `share`
is a live document with people's carets: its photos are the website's people
in `public/people/`, and the caret colours come from `remoteLabelColor`, as in
the editor. The
drawings use the theme tokens, so they follow light, dark and the accent
colour, with the accent kept to one detail per scene. A new empty state gets a
new scene in the same style: soft grey shapes, dashed outlines for what is
missing, and one accent mark. Pass `className="max-w-[9rem]"` in sidebars and
narrow panels. The scenes themselves live in `ui/empty-art-scenes.tsx` and load
just after startup, so they stay out of the first bundle. `EmptyArt` draws its
frame straight away, so nothing moves when a scene arrives. A new large scene
also needs its name in `LARGE_EMPTY_ART` in `ui/empty-art.tsx`; the compiler
flags a mismatch.

An error line under a form or an action is an `InlineAlert` from
`ui/inline-alert.tsx`: red text on a red tint that screen readers announce as
an alert. Pass `icon` (a Lucide icon) to show one before the message,
`bordered` for the framed version dialogs use, and `size="sm"` when it sits
next to larger text. `tone="warning"` turns it amber, for problems that do not
stop anything, such as the problems bar on Settings › Automation. Don't write
those classes by hand. Pass `live={false}` for a note that is on screen from
the start, such as a warning inside a chat row that mounts again as the list
scrolls. It looks the same but has no alert role, so screen readers don't read
it out each time the row comes back.

Notices that have to stay in view sit above the composer in an
`AttachedNoticeStack` from `ui/attached-notice.tsx`. Each `AttachedNoticeItem`
has a `group`. `environment` notices (folder trust, an agent that needs setup)
always come before `attention` notices (sign-in, a question from the agent),
whatever order they arrive in, so rows never swap places. Cards are opaque
`bg-surface-raised`, with the border and icon in the tone's colour (`neutral`,
`warning` or `error`). The warning and error borders are `ALERT_BORDER` from
`ui/inline-alert.tsx`, the same ones `InlineAlert` uses. The live region is just
the row with the icon, title and description: an alert for warnings and errors,
a status for neutral notices. The info button, the actions and the `body` stay
outside it, so typing an API key or pressing a button doesn't make a screen
reader read the card again. A row starts with a 1.5rem icon column, a `Spinner`
while `busy`. Then the title in medium weight with the description after it in
muted text, then the actions, where the first `primary` one is the only primary
`Button`. A dismiss X named by `dismissLabel` (Close by default) comes last. If
the line gets cut off, an info button shows all of it in a tooltip. The button's
name is "About" plus the notice's title, so a stack of notices doesn't end up
with a row of identical buttons. Its 1.25rem slot is kept empty when the line
fits, so the button never changes the width of the line that decides whether it
shows and can't switch itself off and on. `useOverflowing` also ignores a
rounding pixel sideways, as it does downwards. With `minimizable`, a chevron
folds the card down to its title. The `body` is only hidden, so a half-typed
key and a sign-in running in the terminal both carry on. A `body` scrolls past `min(24rem, 40vh)`
and the whole stack past `min(32rem, 50vh)`. Cards fade in over 150 ms on an
ease-out curve when motion is allowed, and leave at once.

By default (`placement="attached"`) the stack is inset 1.375rem from the
composer's sides and its bottom tucks under the card, so only its top and sides
show. Render it right before the card and make sure the card paints over it:
give the card `relative` or anything else that creates a stacking context. In an
empty conversation, use `placement="separate"`: the same cards, fully rounded
and 0.5rem apart, placed 1rem under the composer so adding a notice never moves
it.

An item with `layout: "approval"` is an approval strip: one row, tinted in its
tone over the opaque surface and named as a group by its `title`. Left to right
it shows a 1rem icon, the title in the tone's colour, an optional `count` such
as "1 of 3", the `summary` on one line in mono (cut with an ellipsis) and an
optional `stat` of lines added and removed. The `actions` are compact buttons:
an `outline` one to decline and a `primary` one to accept. Every other answer
goes in the `menu`, behind a square "…" button that opens above the strip at its
end, and a menu item's `warning` becomes its accessible description. A `detail`
adds a chevron that opens the full request above the row. It starts open when
the detail sets `initiallyOpen`, and opens by itself when the `summary` doesn't
fit its line. With `coversSummary`, the line hides while the detail that repeats
it is open. Set `busy` while an
answer is being sent, `error` to show a failed answer as an alert under the
buttons, and `note` to replace the buttons with a sentence once the request
can't be answered. Narrower than 35rem, the strip puts its buttons under the
text. The `summary` takes text or nodes and always runs left to right, so
right-to-left characters in a request can't reorder the strip. Its answer
buttons ignore the second click of a double click, which could otherwise land
on the next request as it takes this one's place. It isn't a live region, so
announce a new request with `announce`.

Errors that aren't about the draft go in a `NoticeBannerLane` at the top of the
conversation. Banners are centred and only as wide as their text, up to 48rem.
Each has a warning or error border and, when it can be dismissed, the same small
X. Only the message is the alert, so pressing Show more or an action doesn't
make a screen reader read the banner again. A message longer than two lines is
clamped, with Show more and Show less. Like the one in `CommentQuote`, the
toggle names the message in `aria-controls`. A problem with the draft itself
stays an `InlineAlert` under the editor.

A faint background behind a page comes from one of three patterns, each an
absolutely placed SVG that ignores the pointer, so its parent needs
`relative`. `GridPattern` and `DotPattern` are the project library's grid and
dots. `RingsPattern` draws circles that spread from the top centre and fade
out. Notes puts it behind the empty panel and an empty Notes Home.

A settings card with a label, an optional description and a control on the
right is a `SettingsRow` from `settings/SettingsRow.tsx`. It also takes
`adornment` for a badge beside the label, `details` for extra lines under the
description, `icon` for a leading icon and `footer` for a line across the
bottom of the card. Use `footer` when the row has a question about what was just
set, such as a key that another action uses: the message with a small amber icon
on the left, and `sm` buttons on the right with Cancel first. Don't put a tinted
`InlineAlert` with buttons inside a card. `SettingsToggleRow` is a
`SettingsRow` where the whole card is the switch, and it takes the same
`details`. Its switch uses `SWITCH_TRACK` and `SWITCH_THUMB` from
`ui/switch.tsx`, so it looks like `Switch` in every theme. Notes go in
`SettingsNote` and file paths in `SettingsPath`.

An Appearance tab that styles text, such as Notes or Visual mode, is built
from `settings/AppearanceControls.tsx`. `AppearanceTabLayout` puts the options
beside a sticky `AppearancePreviewFrame` and stacks them on narrow windows. At
150% app zoom and above it leaves the preview out, so the options start at the
top.
`SettingsGroup` is a titled block of rows. `TypefaceCards`, `FontRow`,
`FontSizeRow`, `LineHeightRow`, `ChoiceRow`, `WidthCards`, `ToggleRow` and
`ColorChoiceRow` read and write one setting by its key through
`useAppearanceSetting`, and each shows a `ResetSetting` button once the value
differs from its default. A font size with a "follow another setting" choice
passes `automatic` to `FontSizeRow`, which shows that choice as its own switch
card above the slider.

A tab strip inside a Settings section remembers its tab through
`useSettingsTab` from `settings/use-settings-tab.ts`. Open Settings without a
destination and it comes back on the session's last section and tab. A link
that names a section opens that section on its default tab, or on the tab the
link asks for.

Connected services in Settings, Integrations use `IntegrationCard` from
`settings/IntegrationCard.tsx`. The default layout matches GitHub, Zotero and
alphaXiv. With `framed` it becomes the bordered card the citation sources use,
with a brand icon, a status badge and a docs link. The parts those cards
repeat live in the same file: `ConnectedBadge`, `IntegrationConnected`,
`IntegrationError`, `IntegrationBusyButton` and `IntegrationKeyField`.

Every rail panel starts with `SidebarPanelHeader` from
`layout/SidebarSection.tsx`, or is a `SidebarSection` when it can fold away, as
Explorer and Search do. Collapsible sections inside a panel use
`SidebarSection` too. Text that has to look like a sidebar title takes the
exported `SIDEBAR_TITLE_CLASS`.

The small uppercase heading above a group of settings or tool fields is a
`SectionHeading` from `ui/section-heading.tsx`. If the heading needs a ref or
an element type the component does not offer, put `SECTION_HEADING_CLASS` on
your own element.

A search palette that opens over the window (the command palette, the
omnibar, the note switcher) is a `CommandDialogShell` from
`ui/command-dialog.tsx`. It brings the overlay, the panel, the field and the
list. `leading` and `trailing` sit beside the field, `placement` and
`className` move and size the panel, and `footer` goes under the list.
`aside` sits to the right of the list, inside the palette, so it can read the
highlighted row with cmdk's `useCommandState`. The snippets mode uses it for
its preview. Its rows take `COMMAND_ITEM` and its groups `COMMAND_GROUP`. A
list that can get long takes `COMMAND_ROW`, which skips drawing the rows that
are out of view.

The palette panel is frosted glass at a 90 percent fill, a little denser than a
menu so the list stays easy to read over busy content, and its group
headings are small uppercase labels. `inputRef` and `onInputKeyDown` reach the
field. `overlay` draws a panel over the list, which the command palette uses
for its actions. Each row's content is a `CommandRowContent` from
`ui/command-row.tsx`. It has an icon tile, the title and a grey subtitle. On
the right it shows a slash command or a shortcut as small keycaps
(`CommandKeys`), a check on the current choice, or a chevron when the row
opens a list. `CommandFooter` is the bar under the list. The context goes on
the left, and the Enter action and the other actions go on the right, each
with its keys. The command palette draws its first rows at once and the rest
just after, and a search shows the best 50 matches, so typing stays quick. A
palette command that opens a list of choices, such as Change
editor theme, passes `choices` in its registry entry and doesn't build its own
picker.

Another program's own icon, such as a browser in a picker, is an `AppIcon`
from `ui/app-icon.tsx`. It takes the icon as a data URL and shows a plain
window until it has one. `size="sm"` fits a menu row.

A Lucide icon that is newer than the pinned lucide-react goes in
`ui/extra-icons.ts`, made with `createLucideIcon` from the upstream SVG so it
takes the same props and class names as the others. Delete it there once
lucide-react ships it. Chat uses `MessagesCircle` from there, and the
annotation review button uses `PencilSparkles`. Two icons there are not newer
Lucide icons. `DocumentPdf` is a page with the letters PDF, drawn in Lucide's
stroke style. It marks the PDF view at the top, the PDF tab of the preview and
Export as PDF (`FileTypeIcon` draws it for `kind="pdf"`). `FileCode2` is
Lucide's earlier drawing of a page with code brackets. The source view button
uses it, because its brackets sit level with the letters of `DocumentPdf`.

A tile that starts something, with an icon, a name and a short hint, is a
`TileButton` from `ui/tile-button.tsx`, such as a new note's starters or the
browsers in the sign-in panel. `className` changes how it is arranged.

Hand-built menus and overflow lists use `MenuRow` from `ui/menu-row.tsx` for
an icon and a label. Radix menus have their own items in
`ui/dropdown-menu.tsx`. A row under the pointer, or one whose submenu is open,
gets a 20 percent tint of the primary colour. The class is
`MENU_ROW_HIGHLIGHT`. The context menu, `Select` items, `MenuRow` and the
command palette use it too. Rows in the sidebars and trees (`TreeRow`, the file
tree, linked folders, a `SidebarSection` header) take the same tint on hover,
`hover:bg-primary/20`. Small icon buttons keep the grey ghost hover. The solid
focus colour only appears after an arrow key. When a menu, a select or a
popover closes after a click, focus goes back to the last element still on the
page that had it, such as the editor or a field in the popover the menu opened
from, and never to the trigger button. A close from the keyboard still returns focus to the trigger. `DropdownMenuItemText` puts a small grey line under an
item's label, for what the action applies to or why it is greyed out, and
works inside a `ContextMenuItem` too. The line is cut to one line by default,
since menu items never wrap; pass `wrap` when it is a sentence that must be read
in full, as in the search mode and model choice menus. A `DropdownMenuCheckboxItem` that sits
among rows led by an icon takes `indicator="end"`, so its icon lines up with
theirs and the check shows at the right end. A menu
that opens from the right edge of the window takes `submenuSide="left"`, so its
submenus open to the left and their chevrons sit on the left and point that way.
A menu item's key goes in the `keys` prop of `DropdownMenuItem`,
`ContextMenuItem`, `MenuRow` or `ToolbarMenuItem`, never in its label. It takes
a key string such as `Mod-Shift-j`, shows it at the right end of the row through
`MenuKeys` from `ui/kbd.tsx`, and sets `aria-keyshortcuts` on the item. Pass
`useShortcutKey(id)` for an application shortcut (`shortcutKey(id)` outside
React) or `builtInKey(id)` for a fixed editor key, so the row shows the key the
user has now rather than the default.

Pass `disabled` to a menu item, a submenu trigger or a `MenuRow` that can't run
right now. The row goes grey and ignores the pointer, so it needs no classes of
its own.

When a menu opens both from a button and from a right-click, write its rows once
and give them a `MenuKit` from `ui/menu-kit.ts`. `DROPDOWN_MENU_KIT` and
`CONTEXT_MENU_KIT` hold the matching item, separator and submenu parts. The
project and folder menus in the library do this.

A name that is edited in place, such as a folder, a workspace, a tab group or a
conversation, is a `RenameField` from `ui/rename-field.tsx`. Enter or a click
elsewhere hands the text to `onDone`, and Escape hands it `null`. Set
`buttonsCancel` when a click on a button beside the field means stop.

A copy that takes a while and can be stopped is a `ProgressDialog` from
`ui/progress-dialog.tsx`, such as Copy into library and Export workspace as zip. It
shows a bar, how much is done and Cancel, and after a failure it shows the
reason and Close.

A right-click menu needs no keyboard code of its own. `installContextMenuKey`
in `lib/context-menu-key.ts`, set up in `main.tsx`, turns Shift-F10 and the
Menu key into a `contextmenu` event on the focused element, placed at the text
cursor in an editor, so any `ContextMenuTrigger` around that element opens.

Keys shown anywhere else use `KbdShortcut` from `ui/kbd.tsx` with the same key
string. It splits the string into keycaps, with symbols on macOS and the key
names of the interface language elsewhere. `lib/keyboard.ts` does the
formatting: `keyText` for plain text such as an announcement, `keyTokens` for
keycaps and `ariaKeyShortcuts` for the attribute. Don't format keys by hand.
Keycaps come in four sizes. Inside an `xs` button use `size="xs"` with
`className="gap-0.5"`, so the caps stay well under the button's height; `sm`
fits a `sm` or default button.

Removed and added text use the diff colours, `bg-diff-delete` and
`bg-diff-insert`, with `-strong` for the change that's selected or hovered.
The git diff view, Notes suggestions and the PDF Annotations panel share them,
so a change looks the same everywhere. In the PDF review and annotation rows,
removed words are also struck through and added words underlined in
`decoration-diff-insert-text`, so a change never depends on colour alone.
`preview/word-diff.tsx` holds those classes once (`REMOVED_WORDS` and
`ADDED_WORDS`), with `WordDiff` for a removed and an added run side by side
and `WordChanges`, which diffs two texts word by word. The review panel, the
annotation cards, the annotation composer and the pin bubble all use it.

Line counts for a change are a `DiffStat` from `ui/diff-stat.tsx`: +N and -M
in mono with tabular figures and short numbers (1.2K). A zero is muted, and
other counts use `text-diff-insert-text` and `text-diff-delete-text`, which
stay readable on muted card fills in both themes. Pass `null` for a side
nobody measured and it's left out. Screen readers hear one sentence, such as
"Lines added: 3. Lines removed: 1.", instead of the digits. `layout="aligned"`
gives each count a fixed-width column so the numbers line up down a list.

A row for a changed file is a `FileChangeRow` from `ui/file-change-row.tsx`:
the file icon, the name and its folder, then the `tag`, `stat`, `action` and
`status` slots. `onOpen` turns the name into a button named by the full path,
and `openLabel` gives that button a tooltip. Add `expanded` and `controls` to
make the row a disclosure for an inline diff. Use `density="compact"` (1.75rem,
folder beside the name) in cards and lists, and `density="comfortable"`
(2.25rem, folder under the name) in Source Control. Only rows you can act on
get the hover tint. A header that isn't a row uses `FileChangeName` for the
same name and folder pair.

The branch list that opens from a button is a `BranchSwitcher` from
`git/BranchSwitcher.tsx`. Source Control and the strip under the composer both
use it, each passing its own trigger as the child. It opens on a Search refs
field, lists the branches with a muted current or worktree tag at the right,
and ends with Create branch. The arrow keys move between the field and the
rows. Typing while a row has focus goes back into the field, and Enter in the
field switches to the first branch that matches. If `onCheckout` returns a
promise, the menu stays open until it settles and shows `error` inside. Source
Control passes `onCreateRequest` to open its own name field under the header.
The strip passes `onCreate`, and the name field opens inside the menu. Both
use `BranchNameForm`. A host outside Source Control gets the list, switching
and creating from `useBranchSwitcher` in `git/use-branch-switcher.ts`. Its
`switchBranch`, which Source Control calls too, saves open files before Git
switches.

A section that folds open is a `CollapsibleSection` from `ui/collapsible-section.tsx`.
By default it's a bordered card with the chevron at the far end, as in Settings.
`variant="group"` drops the card for a small grey heading with the chevron in
front. Use it for groups inside a list, like the Annotations panel's AI review,
Your annotations, Needs placing and Done. `variant="row"` is a plain row with
the chevron in front and a title at normal size, for folding rows that sit
together in one list, like the assistant's tools in Settings.

Its body slides open and shut, and so does every other part that folds. The
slide is `Collapse` from `ui/collapse.tsx`. Put it where `{open && <div>…</div>}`
would go, as `<Collapse open={open} className="…">`. The id, test id and classes
you pass land on the body, as they did on that div, and nothing is left in the
page while it is closed. `keepMounted` keeps the body mounted and hidden for a
body that holds state, and `keepMounted="shell"` keeps only the empty region. A
class that places the fold in its parent, such as `basis-full`, goes in
`wrapperClassName`. The slide stops under reduced motion.

A short note under a list or a form, such as where another setting lives, is an
`InfoNote` from `ui/info-hint.tsx`: small muted text with an info icon in front.

A formatting toolbar that has to fit its width renders its controls through
`ToolbarOverflow` from `ui/toolbar-overflow.tsx`. Each `ToolbarControl` has a
`render` for the bar and a `renderMenu` for the one "More" menu that collects
whatever does not fit. Menu forms are `ToolbarMenuItem` (an action, or a
check item when it has `checked`, tinted `bg-primary/10` while it is on, greyed out with `disabled`), `ToolbarSubMenu` (tinted the same way with `active`), `ToolbarDropdown` (a
popover on the bar and a submenu in the menu) and `toolbarPicker`, which hosts
a popover picker such as the table or symbol picker as a menu row. A dropdown
button on the bar itself is a `ToolbarMenuButton`. `moreBadge` puts a mark on
the More button for the controls folded into it; the sidebar uses it for a dot
when a hidden view has something pending. A toolbar is one row and
doesn't wrap; the Markdown toolbar, below, is the one exception. List the
controls most important first, as whole groups
with their leading divider (`groupControl` in `ui/toolbar-overflow.tsx` joins single
controls into one): whatever doesn't fit moves into More from the right, and
the More button stays at the end of the row. A group can give a `collapsed`
form (its width and render) and says how many tools it holds (`tools`). The
fit folds whichever groups it must to keep the most tools on the bar, so a
folded group can sit before groups that still show; the Notes and Markdown
toolbars fold H1 to H6 into one Text style menu this way. The fit is the pure
`fitToolbar(items, width)` (`fitSteps` lists every state from all shown to
none), so a bar's behaviour at a given width can be tested without a DOM.
A bar with no width yet folds everything into More; pass `showAllUntilMeasured`
to show every control until the first measurement instead. The project
sidebar's view icons use it, so opening a project never flashes a lone More
button, and their More menu lists the views that don't fit in the order the
person arranged them.

Toolbar dividers live in `ui/toolbar-overflow.tsx`. `ToolbarDivider` draws one,
and a fitted toolbar lists one as `dividerControl(id)`. `groupControl(id,
controls, divided)` joins single controls into one group that folds as a whole
and, with `divided`, starts with its own divider.

`ToolbarOverflow` takes `menuTail` for items that always live in its More menu,
such as Delete all; More then always shows, and the row keeps room for it.
`ToolbarOverflow` takes `side="top"` to open More and its tooltip above the row,
for a toolbar near the bottom of a panel.

`ToolbarControl.foldOrder` picks which controls fold first without changing
where they're drawn. The lowest number goes first. Controls without one fold
last, from the end of the row. Every toolbar shares one fit:
`useToolbarFit(controls, { metrics, showAllUntilMeasured })` returns the
container ref, the `shown` and `hidden` controls and the `collapsed` flag, and
`ToolbarMore` draws the More button and its menu.

A tool group that sits in the middle of a toolbar row, like the PDF preview's,
is a `flex-1` slot between the row's left and right ends, with one inner
`mx-auto` row that holds the tools and their More button. The fit measures the
slot, so the tools get all the room between the two ends, and the inner row
centres them in it. The preview bar is three such parts: the Logs and PDF tabs
on the left, the tools in the middle and the settings button on the right. Every
tool is a bar control with a `foldOrder`, so its More button shows only when
something doesn't fit.

`useAvailableWidth()` returns a container ref and that container's width, for a
part that changes its look at a width, such as the preview bar hiding the word
Logs.

A small action group, like the terminal's Split, New, Close and Settings
buttons, is a `ToolbarGroup` from `ui/toolbar-group.tsx`. It's one bordered
frame at `rounded-sm` with a thin rule between buttons, ending in a compact More
button (`ToolbarMenuButton` with `compact`). Give its buttons `GROUP_BUTTON` and
count each one at `GROUP_BUTTON_WIDTH`. A control with a `collapsed` form
switches to it when the row runs short, as it does in `ToolbarOverflow`.
`GROUP_METRICS` counts the frame, the rules and a little room on both sides, so
the frame's shadow isn't cut off. Where `overflow: clip` works, the row clips
only sideways and the shadow shows above and below. Safari 15, the last version
for macOS 10.15, doesn't support it. There the row falls back to `overflow:
hidden`, which still clips it but trims the shadow at the top and bottom. `lead` puts
something in front of the frame that is measured but never folds, such as the
terminal's restricted-folder badge. `groupControl` makes a button and its row in
the More menu from an icon, a label and what it does. Only the terminal dock and
the action output import this file, so the group code stays out of the startup
chunk.

A menu item that can't run yet, such as Revert while an agent is still working,
is a `ToolbarMenuItem` with `waiting` and `describedBy`. Unlike `disabled`, it
stays focusable. It gets `aria-disabled="true"` and an `aria-describedby` that
points at the element saying why. Picking it does nothing and leaves the menu
open, and pointing at it shows that reason in a tooltip. Pass `waiting` on every
render, `false` included, so the item stays the same element when the wait ends
and keeps keyboard focus.

The rich-text pieces both of those toolbars share live in
`components/editor/rich-text-controls.tsx`: `TextColorMenu` (LaTeX colour
names, so a paper still exports them), the alignment items, clear formatting,
`ToolbarPopover` with `FieldForm` for a link or address field, and
`EmojiPopover`. `TextColorMenu` takes an `onColor(spec | null)` callback, not
an editor, so the same menu works on any surface.

A Markdown file has one toolbar in Code, Visual and Both. `markdownRow` in
`components/editor/markdown-toolbar-controls.tsx` builds the row once and
runs it against a `MarkdownTarget` from `markdown-model.ts`.
`visualTarget(editor)` runs the Tiptap commands. `sourceTarget(getView)` runs
those same commands on the Markdown text. It takes the blocks around the
selection plus one on each side, adds the reference definitions they use,
parses them with Visual's parser, applies the command in a hidden editor and
writes them back with Visual's serializer. Only the characters that changed
are replaced, as small separate edits, so comments and other people's carets
stay where they were. A caret is placed only inside the block that holds it,
trying its own line first; if there's no exact spot there, the action does
nothing instead of guessing. Code therefore writes what Visual saves, leaves
the selection where Visual would, and each action is one undo step. The first
key you type after an action goes through the same model when that changes the
result, so Bold at a bare caret followed by typing gives bold text, as it does
in Visual. That key changes only the text next to what you typed: anything else
Visual would rewrite in the block is kept as you wrote it, and if Visual can't
spell the result, the key types plain and the bold waits for the next one.
Nothing in the engine can throw into the editor: an error is reported and the
toolbar falls back to its resting state.

The same slice gives Code its button tints (`modelState`). They update at once
when the caret moves, and after a short pause while you type or in a block
that is slow to read. In a Markdown file Code has Visual's shortcuts: ⌘B, ⌘I,
⌘U, ⌘E, ⌘⇧S, ⌘. and ⌘⇧, for marks, ⌘⌥0 to ⌘⌥6 for paragraph and headings,
⌘⇧7, ⌘⇧8 and ⌘⇧B for lists and quotes (⌘⇧B bolds in a list item, where a
quote can't go, as Visual does), and ⌘⌥C for a code block. An editor key you
set in Settings wins over them. The right-click menu and the command palette
run the same actions; in Visual the palette acts on Visual's own selection. Visual also reads Pandoc's own
`[x]{.underline}`, `[x]{.mark}`, `^x^` and `~x~`, so older files toggle off as
expected. In Both, the right pane is a read-only preview, so the toolbar edits
the code. On a read-only file the formatting buttons are disabled; in a live
shared project only Visual is read-only, so Code and Both keep them. When the
bar has less than about 22 rem beside the mode switch, the formatting group
moves to its own row, and that row starts without a divider.

An emoji picker is the `EmojiGrid` from `ui/emoji-grid.tsx`,
which takes its labels and locale as props; `EmojiChooser` fills them in from
the app.

Tab strips are a `TabsList` from `ui/tabs.tsx`. Pass `scrollable` when the
triggers can grow wider than the strip, so it scrolls instead of clipping, and
`fill` when the triggers should split the full width.

The editor's file tabs, the skill chips above the assistant composer and any
other strip that scrolls sideways with its scrollbar hidden but isn't a
`TabsList` use `hooks/use-sideways-scroll.ts`. `useSidewaysScroll` makes a
mouse wheel scroll the strip sideways and scrolls the active item into view
when it changes or is added, or when the strip changes width. It moves only the
strip. `scrollIntoView` would also scroll the page around it, so a tab strip
inside a long page must never call it. `useScrollEdges`, which `useSidewaysScroll` also
runs, marks the strip with `data-overflow-start` or `data-overflow-end` while
items are hidden past an edge. Put `SIDEWAYS_FADE` on the strip to fade those
edges out instead of cutting the last label off. A strip that fits gets no
fade.

`useScrollEdges(element, { axis: "y" })` marks a vertical scroller with
`data-overflow-top` and `data-overflow-bottom`, and `VERTICAL_FADE` fades those
edges over 1.5rem while leaving the 8px scrollbar lane sharp. The conversation
uses it under its borderless header. Both fades are plain classes in
`globals.css`, `sideways-fade` and `vertical-fade`, so they add no JavaScript.
The hook watches only the scroller's direct children: it measures again when
one is added or removed, and it hears about a child that grows, like a
streaming reply, from the ResizeObserver it keeps on each child. Passing a plain
boolean still works and means the sideways axis. Tailwind only builds the
utility classes it finds spelled out in the source, so never put a class name
together from a template string.

A scrollbar shows while its own area scrolls and for as long as the pointer is
anywhere on its track, where its thumb is wider and darker. It fades 600 ms
later. Every scroller gets this without any work, in one of three ways that
look the same. The editor, the PDF and the long lists draw their own bar with
`useOverlayScrollbar`, so a fast drag never outruns the rows. Any other element
with `overflow: auto` keeps its native scrollbar, styled in `globals.css` and
shown by `installScrollReveal`, which also shows the terminal's. Dragging a
selection or a file across a hidden bar doesn't show it. Don't put a control in
the last 10px of a list that scrolls: the bar takes the pointer there.

With **Always show scrollbars** on, `installScrollbarVisibility` sets
`data-scrollbars-always` on the root element of every window, and `globals.css`
keeps all three kinds in view. A bar that draws itself must therefore stay
correct while nothing scrolls, so observe every element whose size changes how
far the area scrolls.

A resize handle must leave the scrollbar beside it alone, so it covers at most
the empty last 2px of the pane before it. It reaches over the pane after it
instead: `resize-reach-col` and `resize-reach-row` add half a rem of grab area
there without moving the layout.

A suggestion list that opens under or over a text field, such as the `@` and
`/` menus in the assistant composer, is a `Listbox` of `ListboxOption`s from
`ui/listbox.tsx`, with a `ListboxHeading` above each group. The options never
take focus. The field keeps it and points at the highlighted option. The host
places the list with `className`. A list inside a popup that has its own
surface takes `bare`, which drops the list's border, shadow and blur.

A row in a tree, such as an outline heading or a file, is a `TreeRow`
from `ui/tree-row.tsx`. It indents by `depth` and has a label button, a
chevron toggle with `aria-expanded` when `expanded` is set, and an optional
`trailing` slot for a count or badge. It is rounded and inset like a row of
the Explorer: the whole row tints on hover, and the active row keeps that tint,
in the sidebar colours. Hover help on long rows goes in `tooltip`, shown by
`useDelegatedTooltips` on the list.

The strip of short marks beside a document or a conversation is a `MarkRail`
from `ui/mark-rail.tsx`. The mark for the place being read is in the primary
colour. Pointing at a mark widens it and opens a small card with its title and
first lines, and clicking it goes there. The assistant uses it for the
conversation's turns. `OutlineRail` from `ui/outline-rail.tsx` uses it for a
document's headings, in the code editor and in Notes: a lower heading gets a
shorter mark. In the code editor the rail has its own column between the text
and the scrollbar, so it never covers a line. When the marks don't fit, the
rail scrolls: it keeps the place being read in the middle, the wheel moves it,
and a chevron at each end shows there is more that way. It returns to the place
being read when the pointer leaves. It has no background of its own, so the
page shows through it, hovered or not. It hides itself with fewer than two
marks, and the host sets `hidden` when the pane is too narrow (code editor) or
the margin is too small (Notes).

The current block line and the changed-line marks share one gutter beside the
line numbers, `gutterRail()` in `packages/editor/src/gutter-rail.ts`. It takes no
room while both are off. The block line has the cursor's color, and the parent
line is the same color at 35%. The marks differ in shape as well as in color: a
plus, a tilde and a bar. The label you get by pointing at the line is the one the
fold arrows use, `showGutterLabel` in `gutter-label.ts`.

These aids take their colors from the editor theme. `--cm-theme-added`,
`--cm-theme-modified` and `--cm-theme-deleted` color the marks, and
`--cm-theme-bracket-1` to `--cm-theme-bracket-3` color the brackets. A
`[data-editor-theme]` block sets them when the theme's syntax colors, which are
the fallback, are too alike to tell apart. The minimap paints with the syntax
colors. An editor that doesn't wrap its lines gets `opaqueGutter`, or text that
scrolls sideways shows through the line numbers.

Anything you can drag to a new place shows the same two marks while you drag
it, both `DragMark` from `@oleafly/workspace/DragMark`. `kind="origin"` is a
dashed 2px border on the place it came from, and `kind="landing"` is a solid
2px border on the place it will go. Panes, sidebar sections, sidebar icons,
tabs and Explorer files all use them. The landing mark sits on one whole thing,
never between two: the tab or section whose place you are taking, the room
right after the last tab, the half of a pane a split will fill, or a folder
with everything shown inside it. When letting go would change nothing, only the
origin mark shows. `markRect` from `@oleafly/workspace/geometry` insets a mark
that covers a pane or a section.

Menus, dropdowns and popovers use the `FROSTED` surface from `lib/utils.ts`, the
same one as the assistant's input. It is solid on Linux, and wherever the
system can't blur or the reader asks for less transparency. Every menu takes
it, hand-built ones too: selection menus, listboxes, floating toolbars and
context menus. None uses a solid `bg-popover`. A blur only sees what its
nearest blurred ancestor painted, so never nest two frosted surfaces: a menu
that opens outside a frosted card is a sibling of that card, as the composer's
`/` and `@` menus are, and a part inside a frosted popup draws no blur of its
own. Toolbar menu rows all start at
the same left edge, with no inset, so their icons line up. Menu item labels stay on one line; the menu widens to fit the longest one.

A dialog that asks for one name, such as Save layout or Save as new profile, is a
`NameDialog` from `ui/name-dialog.tsx`: a title, one field, a submit button with
an icon, and `error` under the field. Pass `nested` when it opens over another
dialog, such as Settings.

A download is a `DownloadButton` from `ui/download-button.tsx`, a round primary
arrow with the action in its tooltip. A button with words, such as Download
all, uses the `CircleArrowDown` icon.

A button that removes, deletes or clears something takes the `danger` prop, so
pointing at it tints it red. A plain `<button>` gets the same from
`DANGER_HOVER` in `ui/button.tsx`. The solid `destructive` variant is for the
button that confirms.

`RadioGroupCard` in `ui/radio-group.tsx` is a radio option shown as a picture
with a label under it. Use it inside `RadioGroup` when people choose by
looking, like a theme or a layout. The selected card gets a border in the
primary color and a check next to its label. Arrow keys move between cards,
the same as any `RadioGroup`. A selected card built from a plain button gets
the same 2 px border from `SELECTED_BORDER` in `ui/selected-border.ts`.

A tab strip or switch shows its choice with a `SlidingHighlight` from
`ui/sliding-highlight.tsx`, which slides to the chosen item. Put it first in a
`relative isolate` row. `TabsList` and `SegmentedControl` already have one.
A round switch built by hand takes its track from `tabsListVariants` and its
highlight from `TAB_HIGHLIGHT`, with `column` set. The gap around the chosen tab
is the track's transparent border, not padding: browsers round a border to whole
screen pixels, so the gap is the same on every side at any zoom or text size.
On keyboard focus the highlight itself takes the focus colour.
The highlight under the chosen tab or segment is `ACCENT_HIGHLIGHT`, the solid
accent in both themes, like the editor's Code, Visual and Both switch. The
chosen label takes `ACCENT_HIGHLIGHT_TEXT`, so it stays readable on the accent.

A resize line between panels, in any direction, turns the accent colour
(`bg-primary`) while it is hovered, focused or dragged, and is the border colour
otherwise. The accent line is 2 px (`w-0.5` or `h-0.5`) even when the grab area
around it is wider.

A list of sections down the side of a window, like the one in Settings or in
the server admin console, is made of `NavItem`s from `ui/nav-item.tsx`, with a
`SlidingHighlight` in `NAV_HIGHLIGHT`'s colours behind them. The current item
gets `aria-current="page"` and the same highlight as a chosen tab: the solid
accent, with its label and icon in the accent's foreground colour. The others tint on hover and on
keyboard focus. A label too long for the column, as in some translations, wraps onto a second line
under its first word, with the icon beside the first line.

The row of view icons across the top of the sidebar marks the chosen view
with a `TabIndicator` from `ui/tab-indicator.tsx` instead of a filled
background: a 3 px accent bar, 20 px wide, with rounded top corners and a flat
bottom that sits on the row's bottom border, centred under the icon. The
chosen icon keeps the foreground colour. It rides
in a `SlidingHighlight` with `column` set, which follows the chosen item across
and spans the row's full height, so the bar slides between views and always
stands on the bottom line. The assistant's tab bar marks its open tab the same
way, with the bar stretched under the tab's icon and title instead of a filled
pill. In the top bar, the assistant and terminal buttons carry the same bar on
the toolbar's bottom border while their pane is open. The PDF preview bar marks
every toggle that is on the same way, such as the outline, Find, dark mode,
reader view and the page layout in use. A toggle there has no filled
background.

Every colour choice uses Oleafly's own picker, never the system one.
`ColorPickerPanel` from `ui/color-picker-panel.tsx` is the picker itself: a
saturation and brightness area, a hue track, an eyedropper where the webview
offers one, and a HEX, RGB or HSL field that takes typed values on Enter. Both
sliders move with the arrow keys. A field that needs a colour uses
`ColorPicker` from `ui/color-picker.tsx`: a round swatch (`CustomSwatch`,
rainbow while empty) that opens the panel in a popover. A colour submenu, like
a project's or a terminal's, ends its named swatches with a `CustomColorItem`
from `ui/custom-color-item.tsx`: a Custom color submenu that holds the panel,
since a popover would close with the menu, and ticks itself when the current
colour is a custom one.

A side list of resizable sections, like the files panel's Explorer, Task
outputs, Outline and Structure, has a right-click menu of
`ContextMenuCheckboxItem`s that show or hide each section. A section the view
can't show right now stays in the list, greyed out.

A side list whose rows each carry their own switch, like the snippet
collections in Settings, uses card rows instead: a bordered `h-10` row with the
icon, name and count in one button and the `Switch` in a fixed slot on the
right. The chosen row gets `SELECTED_BORDER` and a `bg-primary/15` tint, so the
switch stays visible on it. A row with no switch keeps the empty slot, so the
counts line up, and the add action below is a dashed row of the same height.

A row that shows where the current page sits, like the bar over an open note,
is a `Breadcrumb` from `ui/breadcrumb.tsx`. Give it an `aria-label`, put a
`BreadcrumbList` of `BreadcrumbItem`s inside, and put a `BreadcrumbSeparator`
between each pair. A place you can go back to is a `BreadcrumbLink`. When the
crumb runs an action or opens a menu, pass `asChild` and a `button`. The last
place is a `BreadcrumbPage`: it gets `aria-current="page"` and the foreground
colour, and it ends in an ellipsis when it runs out of room. The places before
it stay muted until hovered or focused. The separator is a chevron that screen
readers skip. The note header and the editor's section bar use it, and so does
the path above the References panel.

A row of figures, like the storage summary in Settings or the numbers on the
admin console overview, is a `StatGrid` from `ui/stat-grid.tsx`. Each figure
has a label, a value and, if it needs one, a short detail line.

Tables are built from `ui/table.tsx`. A column the reader can sort by gets a
`SortableTableHead` (`label`, `sortLabel` for the button, `direction`,
`onSort`, `numeric`), which sets `aria-sort` and draws the arrow. `nextSort`
gives the next `SortState` after a click: the first direction for a new
column, then the other one, and with `clearable` no sort after both. A
windowed body pads the rows it skips with `TableSpacerRow`.

A month grid is a `Calendar` from `ui/calendar.tsx`, and a date field that
opens one is a `DatePicker` from `ui/date-picker.tsx`. Its button is `bg-field`,
like every other field. Pass `components` to
replace one part of the grid, such as the day button, the week number or the
caption. The kit keeps its own chevrons. The bar with the month arrows lets
clicks through everywhere but the arrows, so a caption can be a button. It
lines up with the caption whatever padding you give the grid.

A menu or small form that opens from a button is a `Popover` from
`ui/popover.tsx`. The button is part of it and the popover keeps its own open
state. `PopoverItem` is a row that runs an action and closes the popover.

A card that belongs to something on screen that is not a button, such as a
text selection in a PDF, is an `AnchoredPopover` from `ui/anchored-popover.tsx`,
a file of its own so the app's first chunk doesn't carry it. The
caller owns `open` and `onOpenChange`, and there is no trigger. `anchor` is a
function that returns a `DOMRect`, or any object with `getBoundingClientRect`,
such as a `Range`. The popover reads it again whenever it repositions, so the
card follows the selection while the page scrolls or zooms. Pass the element
that scrolls with the anchor, or any element inside it, as `contextElement`.
Without it the popover only follows scrolling of the window. `side`, `align`
and `sideOffset` place the card, and `hideWhenDetached` hides it while the
anchor is scrolled out of view. `sides` takes an order of sides instead of one
`side`: the card measures itself and goes to the first side with room for it
next to the anchor, so it never covers what it points at, and it checks again
when it resizes or the page scrolls. With no side that fits it takes the
roomiest one. The PDF annotation composer passes bottom, top, right, left. `container` renders the card inside an element
other than the page body, and `collisionBoundary` keeps it inside an element
such as a scroller. The PDF review bar passes both so it stays over the PDF. `ariaLabel` names the dialog. `bare` drops
the card's border, background and padding but keeps its shadow, for content
that brings its own box, such as a `CommentComposer`.

A popover built on Radix directly, like the model picker, adds `FROSTED` from
`lib/utils.ts` and sets `data-glass`, so the dark theme's solid dialog
background leaves it alone. A frosted panel holds any fixed element inside it
in place and clips it, so submenus and nested popups open in a portal.

A caption that lets people jump to any month is a `MonthPicker` from
`ui/month-picker.tsx`. Its trigger reads like "November 2026" with a small
chevron, and opens a `Popover` with the year between two arrows and the twelve
short month names in a grid of three. Give it `month` and `onMonthChange`;
inside a `Calendar` caption, pass `goToMonth` from `useDayPicker`. The current
month is filled with the primary colour. The month on show is shaded and takes
focus when the popover opens, through the `onOpenAutoFocus` prop of `Popover`.
Choosing a month closes the popover. Children go
under the grid as extra actions, usually `PopoverItem`s, which close it too.

A search box that takes qualifiers such as `engine:typst` is a `QuerySearch`
from `ui/query-search.tsx`. Give it a schema from `@oleafly/search-query` and
the analysed query; it brings the highlighting, the suggestion dropdown, the
keyboard handling and the warnings. Its suggestion list opens in a portal
with the popover's frosted surface, because a list inside a frosted bar like
the Library's can't blur what is behind it. Highlighted words inside a text field,
like the skill and mention chips in the assistant composer, take the classes
in `ui/inline-token.ts`. A command or file name inside a translated sentence,
such as `flatpak update`, is a `<code>` element with `INLINE_CODE` from the
same file, passed to `Trans` as its `code` component.

`QuerySearch` takes `trailing` for controls at the right end of the box, such
as the search mode button or a `Kbd` hint. They sit after the clear button and
the text field narrows to make room, so several fit. The mode button is `SearchModeMenu` from
`ui/search-mode-menu.tsx`: Best match, Exact text, Regular expression or
Fuzzy, with its labels in `common.searchModes`. The caller keeps the mode, and
`store/search-modes.ts` remembers one per search scope.

Matched parts of a result are marked with `Highlighted` from
`ui/highlighted.tsx`, given the text and `[start, end]` ranges in UTF-16 units,
which is what the Rust searches return. `highlightParts` in the same file
gives the pieces without the markup, and `markClassName` recolours the match, as
the sidebar's Search does with orange.

Text fields are an `Input` from `ui/input.tsx`. When a field has to keep its
text exactly as typed (an ID, a path, a URL, a command, code), spread
`LITERAL_INPUT` on it: that turns off autocorrect, automatic capitals and
spelling marks. Search and filter fields spread `SEARCH_INPUT`, which turns off
autofill as well. An `Input` with `type="search"` picks up `SEARCH_INPUT` by
itself, and one with `type="url"` or `type="email"` picks up `LITERAL_INPUT`,
so the spread is only needed on plain text fields. `SearchField`,
`QuerySearch`, `FindBar`, `CommandDialogShell` and the emoji search have it
already. A placeholder too long for its field ends in an ellipsis
(`placeholder-shown:text-ellipsis`) rather than stopping mid-word. German
labels run long, so this comes up.

A label over a form control is a `Field` from `ui/field.tsx`. Pass the
control's `id` and the label points at it. Leave `id` out when the field holds
controls that name themselves, like a segmented control or a row of chips.
Anything that belongs under the control, like the Regular expression checkbox
under a snippet's trigger, goes in as a child after it. The label is a block, so the gap under it is the same whether it is a real `<label>` (when you pass `id`) or a plain caption.

A plain filter box at the top of a panel, with a search icon and a clear
button, is a `SearchField` from `ui/search-field.tsx`. Clearing it puts focus
back in the field. Pass `clearOnEscape` to let Escape empty it as well. While
it has text, Escape only empties it, so a dialog around it stays open. Once
it's empty, Escape goes on to the panel or the dialog as usual. A `Dialog`
keeps this rule for any element marked `data-modal-escape-inner`. The browser's
own clear button is hidden, so the field never shows two. Pass
`variant="underline"` for a field without a box: only a rule under it, which
takes the focus colour, as in the model picker. Pass `initialFocus` when a
dialog should open with the caret in the field.

A `Select` with a long list can have a search field at the top. Pass `search`
to `SelectContent` with the query `value`, `onChange` and a `label`. Add
`onEnter` if Enter should pick the first match. Typing on a row goes into the
field, and Escape empties the field before it closes the list. The field keeps
focus while the list filters. Render only the matching rows, plus a short line
when nothing matches. The agent list in the new research task dialog works
this way.

A floating "find in this view" panel is a `FindBar` from `ui/find-bar.tsx`.
It brings the field, a match count that screen readers announce, the
previous, next and close buttons, and Enter, Shift+Enter and Escape. The host
passes its search adapter as `onStep`, plus optional `toggles` (match case and
so on) and an optional `replace` row. The terminal and the PDF preview use it.

Code, config, commands and any other text a reader may want to copy go in a
`CodeBlock` from `ui/code-block.tsx`. It brings the copy button, which sits in
the top right corner of the block and shows when the pointer is over the
block or keyboard focus is inside it, and stays visible on touch screens.
`code` is the text that gets copied, children (when given) are what the block
shows, such as highlighted tokens, and `preClassName` adjusts the block's
size and colors. Code blocks share one surface: the `--code-block-bg` token
(`bg-code-block`), a soft grey in light mode and the muted tone in dark mode,
with the `xl` radius. The editor's `pre`, chat replies and published notes use
the same surface. A block that isn't a `<pre>`, like a rendered diagram, wraps
its content in `CopyableBlock` from `ui/copyable-block.tsx`. Logs, error output and
plain text previews stay as a plain `<pre>`.

A rendered block, such as a diagram, chart, embed or table, sits in a
`BlockFrame` from `ui/block-frame.tsx`: a small uppercase `label` in the top
left, `actions` in the top right, the body, and a `message` that replaces the
body when there is nothing to draw or drawing failed. `framed={false}` drops
the border and padding, which is how `CopyableBlock` uses it. Code that builds
the DOM itself, like an editor node view, uses the same classes through
`BLOCK_FRAME`, `BLOCK_SURFACE`, `BLOCK_LABEL`, `BLOCK_ACTIONS`,
`BLOCK_MESSAGE`, `BLOCK_CARD` and `BLOCK_REVEAL` (shown while the block is
hovered or focused). A copy button built that way takes `COPY_BUTTON_CLASS`
and `COPIED_FEEDBACK_MS` from `ui/copyable-block.tsx`. A one-line block, like a
shell command to copy, passes `centered` to `CopyableBlock`, which centres a
slightly smaller copy button on the line instead of hanging it from the top
corner.

Chat code blocks can carry more actions next to Copy. Wrap the conversation in
`CodeBlockActionsProvider` from `ui/markdown.tsx` and pass it a component. The
renderer hands it to `CopyableBlock` through `actions`, which sit just before
the copy button, for every code block that has finished streaming, with the
block's language and text, and the component decides whether to show anything.
The assistant panel passes `TerminalRunAction`, which offers Run in terminal for
one-line shell commands.

Highlighted code is coloured by one map in `globals.css`: any element with
the `code-tokens` class colours the `tok-*` spans inside it from the
`--cm-*` variables. `HighlightedCode` in `ui/code-highlighter.tsx` adds that
class itself. An editor that decorates text instead of rendering React calls
`tokenSpans(language, text)` from the same file after
`loadHighlightLanguage(language)`, and puts `code-tokens` on the block.

Colours with a meaning have tokens: `--diff-insert`, `--diff-delete` and
their `-strong` forms for changed lines and changed words,
`--diff-insert-text` and `--diff-delete-text` for counts and other small text,
`--diff-delete-chunk` for a removed block in the unified diff,
`--diff-collapsed` and `--diff-collapsed-hover` for the band that folds
unchanged lines, and `--chart-1` to `--chart-8` for chart series. All of them
switch with the dark theme.

The CodeMirror merge views only read diff tokens. Deleted blocks use
`--diff-delete-chunk`, and change bars use `--diff-insert-strong` and
`--diff-delete-strong`. The 1.5rem band that folds unchanged lines uses
`--diff-collapsed`, `--diff-collapsed-hover` on hover, and 0.6875rem sans text.
Each selector repeats its class four times so it beats the merge package's own
colours. `globals.test.ts` fails if a hex value comes back into these rules or a
token goes missing from either theme. `bg-diff-collapsed` and
`bg-diff-collapsed-hover` exist as Tailwind colours too.

The assistant draws on two surface tokens. `--surface-raised`
(`bg-surface-raised`) is the layer that sits on the conversation, like the
composer card and attached notices. In the light theme it equals the page
background. In the dark theme it is 97% background and 3% text colour.
`--message-bubble` (`bg-message-bubble`) fills the user's messages with the
primary colour in both themes, and `--message-bubble-foreground`
(`text-message-bubble-foreground`) is the text on it, so the accent colour and
the theme presets move it along. `globals.css` keeps the selection, links,
inline code and mention pills inside `[data-message-bubble]` readable on that
fill, and the Show more button uses the foreground token. `--surface-sunken`
(`bg-surface-sunken`) is a quiet tile on the card, 92% background and 8% text
colour, like the chips above the composer. The raised surface and the sunken
tile are sRGB mixes of `--background` and `--foreground`, so presets and custom
themes get matching values without new palette fields. `--composer-radius` (`rounded-composer`,
1rem) rounds the composer card. Keep these tokens on assistant surfaces.

When a browser has no `color-mix()`, as on macOS 10.15, which stops at Safari
15.6, Tailwind falls back to the first colour in the mix. So write the
background, or `transparent`, first in any mix behind text: the text then lands
on the plain background instead of a solid accent or its own colour.
`globals.test.ts` checks every tinted background in `globals.css` for this.

`.ai-shimmer` and `.ai-shimmer-icon` don't change, so the rest of the app looks
the same. The assistant adds modifiers to that one shimmer. `ai-shimmer
ai-shimmer-timeline` runs a 4.5rem bright band across a running row's muted
label, 30 steps per 2.2 second pass. `ai-shimmer-overlay` goes on an
`aria-hidden` copy of a label that sits over the muted original inside a
`relative` wrapper, and shows the band in the full text colour. The original
stays real text, so selection and screen readers still work.
`ai-shimmer-icon ai-shimmer-timeline` moves the icon pulse to the same timing.
Pause them off screen with an inline `animation-play-state: paused` driven by
`use-near-viewport`. With reduced motion on, the band stops, the overlay is
hidden and a running label keeps its muted colour. Forced colours draw the label
in the system text colour. Anything that slides in uses `ease-drawer`
(`--ease-drawer`).

An image from another site waits behind a `RemoteImageNotice` from
`ui/remote-image-notice.tsx` until the reader asks for it. Whether it may
load comes from one store in `lib/remote-image.ts`: `remoteImage(src)` says
whether a source is remote, `remoteImageAllowed(url)` checks the images
loaded this session and the hosts trusted in Settings, `allowRemoteImage`
and `trustRemoteImageHost` change it, and `subscribeRemoteImages` tells a
view to look again. Chat replies and notes both use it.

Markdown outside an editor goes through `renderMarkdownDocument` in
`ui/markdown-renderer.tsx`, which brings GitHub tables, math and a render
cache. A screen with its own look passes options: `components` (replaces the
chat components, so spread `markdownComponents` to keep some of them),
`rehypePlugins` (run before KaTeX), `urlTransform`, and a cache `namespace`
of its own.

When an assistant reply names a file or folder, it shows a `PathChip` from
`ui/path-chip.tsx`. The chip is a button named by the base name, with the file
or folder icon, on the bordered teal pill. It uses normal line height, which
keeps a line with a chip as tall as the lines around it. Hover shows the full
path (home as `~`) and a click opens it. Chips need a `PathResolverProvider`
from `ui/path-resolver.tsx` above the reply and `paths` on its `Markdown`. The
renderer then asks the resolver about each inline code span and each link
without a URL scheme. A link the resolver knows turns into one chip. Inside any
other link, a file name stays inline code, so a link never holds a button.
Anything else the resolver doesn't know stays inline code or a link. Links to
Windows drive paths like `C:\` never reach the resolver, because the Markdown
URL check empties them. Punctuation right after a chip stays on the chip's line.
Keep the resolver object stable, because every span that asks it renders again
when it changes.

`ui/inline-token.ts` has `INLINE_PILL_BLUE`, `INLINE_PILL_TEAL` and
`INLINE_PILL_TEAL_BORDERED` for tokens drawn as filled pills. A negative margin
cancels the padding, so a pill takes no more room than its text and the
composer's highlight layer lines up with the characters under it. A chip in
prose, like `PathChip`, drops that margin. `QuerySearch` keeps the
`INLINE_TOKEN_*` classes.

Prose inside `.chat-markdown` has a 1.625 line height and 0.65rem between
blocks. The container sets the base size, usually `text-sm`. Headings are
weight 600 and sized in em. At 0.875rem that gives 20, 18, 16 and 14px headings
with 20px above and 8px below, and smaller prose, like the 0.6875rem sub-agent
output, scales them down with it. Lists use disc, circle and square markers with
0.25rem between items. Nested numbered lists in replies go from numbers to
letters to roman numerals. In the user's own messages they stay numbers at
every level. A numbered list keeps its own start, so a list that picks up after
a code block goes on from 10 instead of starting again at 1. The gutter is
1.25rem and widens to 4ch or 5ch when the list's last number has two or three
digits, so the numbers fit. Links are blue with a dotted underline on hover and
focus, and quotes get a 2px rule. Inline code is 0.85em on a 10% tint of the
text colour, and table rules are the border colour at 60%. Code blocks keep
their `CodeBlock` look.

A colour the user can pick is a `ColorSwatch` from `ui/color-swatch.tsx`:
a round toggle with `pressed`, a check mark when chosen, and its `name` in a
`Tooltip` (`label` overrides the screen reader name, `size` is `sm`, `md` or
`lg`). A colour shown next to a label, like a project's colour in a menu, is
a `ColorDot` from the same file. A project's colour comes from
`useProjectColorOf` in `store/project-colors.ts`, which applies the colour
picked in the library, then the project's own, then the default. Anything
that isn't a six-digit hex colour is skipped.
A project's cover is a `ProjectCoverMark` from `ui/project-cover-mark.tsx`:
a small swatch in the project's colour. The strip under the composer shows it at
the default size, a round dot as tall as the icons beside it. The Library's list rows use `size="lg"` and put
the thumbnail inside.

Every swatch has an edge from `SWATCH_EDGE`, including the `ColorPicker` in a
theme field. It is a border in 30% foreground, drawn outside the colour, so a
swatch that matches the card behind it still shows up in light and dark mode.

A colour that is saved somewhere slow, like a project's cover, passes the
picker's `onChange` through `useSettledValue` from `hooks/use-settled-value.ts`,
so dragging around the picker saves once, after it stops.

A short list of named items, like the projects a dialog asks about, is a
`DetailList` from `ui/detail-list.tsx`. Each item gets a `key`, a `title` and
one line of `detail` under it. Past about four rows the list scrolls, which
keeps a `ConfirmationDialog` from growing taller than the window.

When the person picks one item from such a list, like the new owner of a
shared project, use `DetailChoiceList` from the same file. It takes the same
items plus an optional `leading` element, such as an `Avatar`, and draws them
as a radio group whose chosen row gets the primary tint. Give the
`ConfirmationDialog` around it `confirmDisabled` until something is picked.

A notice strip above the editor is a `WorkspaceBanner` from
`ui/workspace-banner.tsx`, in the `primary` or `warning` tone. Its buttons
are `WorkspaceBannerButton`s in the same tone. When a button's action fails,
a `WorkspaceBannerAlert` under the row says why.

A one-time offer in the bottom corner, such as adding the Finder Quick Action
or opening document types with Oleafly, is an `OfferCard` from
`ui/offer-card.tsx`. It takes an icon, a title, a message and a close button,
and turns the message into an alert when `failed` is set. Its buttons are
`OfferCardAction`s, `primary` for the offer and `secondary` for "not now".
Only one offer shows at a time, so a second one waits until the first closes.

Cards that float in the bottom right corner of the window, such as an outside
MCP client's approval strip or "Subagent needs approval", go in a
`FloatingDock` from `ui/floating-dock.tsx`. There is one per window. It keeps
them 1rem from the edges, above the page and any full-window tool, and stacks
them upward 0.5rem apart so two cards never cover each other. Each card sets
its own width and stays inside the window.

Hover help is a `Tooltip` from `ui/tooltip.tsx`, never the native `title`
attribute. It renders into the body and stays inside the window. Its `keys`
prop shows the action's key after the label; `TooltipIconButton` takes `keys`
too and also sets `aria-keyshortcuts` on the button. A tooltip opens on hover
and on keyboard focus, stays open while the pointer is over it and closes with
Escape. Only one is open at a time, and moving to another button hands over at
once instead of waiting for the delay again.

A tooltip adds itself to its control's description only when it says something
new: if an element the control already points at with `aria-describedby` has
the same words, screen readers hear them once. `describeWith` in
`ui/tooltip.tsx` does this for `Tooltip` and for `useDelegatedTooltips`, and
removes only its own id when the tooltip closes. A delegated tooltip follows its
control: when `data-tooltip` changes or goes away while it shows, the bubble
changes or closes with it. Pressing inside a bubble, for example to select a
path, leaves it open.

`useDelegatedTooltips(containerRef, options)` takes an optional `render(target)`
that returns what the bubble shows for that control, such as the PDF
annotation pin bubble with its number, author, time, kind and note. It falls
back to the `data-tooltip` text when `render` returns nothing, and that text
still describes the control for screen readers. `bubbleClassName` widens or
restyles the bubble (the pin bubble is `max-w-80`). The bubble also closes when
any list inside the container scrolls.

Pass `bubbleClassName` to `Tooltip` when a bubble needs its own font or width.
It's merged after the defaults, so it can replace the 260px cap. Paths use
`PATH_TOOLTIP_CLASS` with `PathTooltipLabel` from `ui/path-chip.tsx`: 0.6875rem
monospace, up to 30rem wide, selectable, left to right, and wrapped only after a
`/` or `\`.

`TooltipIconButton` takes `tone="muted"` for header and toolbar icons. It stays
muted until hovered and keeps its fill while its menu is open.

A message that only a screen reader needs, such as "Tab moves focus" after a
mode switch or the key a shortcut now has, goes through `announce(message)`
from `ui/announcer.tsx` (`"assertive"` as the second argument for an
interruption). Each window mounts one `Announcer`. Don't add a live region for
a one-off message.

Modal content goes in a `Dialog` from `ui/dialog.tsx`. A yes or no question
is a `ConfirmationDialog` from `ui/confirmation-dialog.tsx`. A dialog that
needs its own layout uses `ModalShell` from `ui/modal-shell.tsx`, which brings
the backdrop, the panel, and the same focus and Escape handling as the kit
dialogs. Its `layer` prop picks one of three stacking levels: `dialog` for
most dialogs, `raised` for one that opens over Settings, and `nested` for a
dialog opened from inside another.

A dialog that writes into the editor closes before it writes.
`closeDialogThen(close, insert)` from `ui/dialog.tsx` closes it straight away,
so its focus trap lets go, and then runs the insert, which leaves the caret or
the selection in the focused editor. A closing `DialogContent` never takes the
focus back from an element that has it by then, so the editor keeps it. Insert
figure and Import table work this way.

Select lists, dropdown menus, context menus and popovers render in a portal at
`z-[130]`, above every modal level, so one opened from inside a dialog always
shows. Don't pass a `z-` class to them.

Every modal has the same surface. `DialogContent`, `ModalShell` and the New
Project dialog carry `data-modal-surface`, which is `#181818` in the dark
theme. Popovers and menus are frosted instead. A new modal that
draws its own panel adds the attribute. Don't tint the panel underneath it.
A viewer that should let the page show through, such as the image preview,
passes `glass` to `ModalShell`: the panel takes `GLASS_PANEL` and carries
`data-glass` in place of `data-modal-surface`, so the dark theme keeps it
translucent.

A `Dialog` is on the same modal stack as `ModalShell`. A dialog opened from
Settings, or from another dialog, gets Escape, Tab and outside clicks to
itself, and the one underneath stays open until its turn comes. Opened from
inside a `ModalShell`, `DialogContent` draws its backdrop and panel at the
`nested` level on its own, so a dialog in Settings sets no z-index. When a
`Dialog` or `ModalShell` opens, focus goes to the element marked
`data-modal-initial-focus`, else to its first text field, else to the panel
itself. It never starts on a button or an info icon, so no dialog opens with a
button in the focus colour or a tooltip already showing. Tab moves on to the
first control. The question before an action runs is the one exception: it is
made for the keyboard, so its Run button has the focus when there is nothing to
fill in. It passes `focusNow`, which moves the focus in the same moment the
dialog appears, so a key pressed early can't reach the document behind it. When a
`Dialog` closes, focus goes back to the control that opened it. A
`DropdownMenu` inside a `ModalShell` is non-modal unless it passes `modal`.
A modal menu marks everything outside it `aria-hidden`, and WebKit then
re-checks the whole dialog for accessibility on every open, close and hover.
With a large section open and an accessibility client running, the app hangs.
Escape in an open menu or select closes only the menu. A detached PDF window
stays above its main window, and `watchFloatingLayers` in
`ui/floating-layers.ts` steps it below while the main window shows an open
menu, select, popover or context menu, the same as for a dialog. It counts
every Radix popup through its content wrapper, so a new menu needs no code of
its own. Settings is the
same size on every section and tab. A section that needs more room arranges
itself by its own width with a container query. The Notes appearance preview
does this: it sits beside the options when there is room and above them when
there isn't.

Comment threads and project chat, on the desktop and in the web client, come
from `ui/comments/`. `CommentThread` draws a whole thread from a plain
`CommentThreadModel`: the quote, author rows with a relative time and the exact
time in a Tooltip, replies that fold behind a count once there are two or
more, a Reply link that opens a composer with an @mention of the person being
answered, a ⋯ menu on hover (Edit, Copy link, Resolve thread, then Delete in
red), and resolved threads folded to one line until opened. `CommentItem` is
one message on its own. Its action line
holds the reaction pills (`ReactionBar` from `comment-reactions.tsx`: border
pills with `aria-pressed`, your own in `bg-primary/10`, a Tooltip naming who
reacted, and a smile-plus button that opens the quick six with an optional
full-picker slot) followed by Reply. `useReactions` holds the optimistic
reaction state, so `ReactionPills`, `ReactionAdd` and `ReactionError` can sit
in different places and still share it. Chat rows are
`CommentItem variant="bubble"`: the body sits in a white `rounded-2xl` bubble
with the `sidebar-border` border, at most 80% wide. Other people's messages
sit on the left with the avatar beside the bubble and the name and time above
it. Your own sit on the right with only the time. The React button and the ⋯
menu sit beside the bubble on its inner side and fade in on hover or focus.
That side column always keeps the same width, and the "New" badge sits over it
until you hover, so a bubble never rewraps when its state changes. The reaction
pills and "Waiting to send" go under the bubble. `chatGroups(messages)` marks
which messages continue a group: the same verified author, neither deleted,
and less than five minutes after the group's first message. A follow-up gets
`continued`, which drops the avatar and name and sets it 4px under the one
before instead of 12px. Its time moves to a Tooltip on the bubble, and screen
readers still hear it. Bodies are a Markdown subset (`**bold**`,
`_italic_` or `*italic*`, `~~strike~~`, inline code, `-` and `1.` lists, @mentions, plain
http links, always underlined so they don't depend on colour) parsed by `comment-markdown.ts` and drawn by `CommentBody` as React
elements, never as HTML. `CommentQuote` is the quoted text, clamped to two
lines, grey and struck through with an Outdated pill when its text changed or
was removed. Its `action` slot holds the thread's Resolve check at the chip's
right end; the check is hidden until the card is hovered, holds keyboard focus
or is selected (always shown where there is no hover), and moves to the first
message's header when a thread shows no quote, where it joins the ⋯ pill and
stays while that message is deleted or being edited. A suggestion's discussion is the same
`CommentThread` with `embedded` on both clients (`EmbeddedThread` on the
desktop). Thread cards (and the suggestion cards beside them) use
`commentCardClass(selected)`: `bg-background` on the grey rail with a hairline
border. Hover is a border colour change (`foreground/25`, so it shows in light
mode too), and the selected card is the `accent` tint with no visible border. Every name and time row is a `CommentByline`. The name gets its own 24px
line. If the time, "· edited" or a "New" badge doesn't fit after it, it moves
to the next line, so nothing is cut to a fragment and the name never moves. A
time wider than the whole row wraps at its spaces. A name is cut with an
ellipsis only when it doesn't fit its line, and when the name is alone on that
line, the room kept for the pill counts against it. A suggestion's
Inserted or Deleted tag sits outside the byline, and "Waiting to send" goes on
its own line under the body. In a message header the ⋯ menu, and the Resolve
check in a thread without a quote, share one tinted pill at the end of the
header's last item. Its real width (one or two buttons) is kept free beside the
time, "· edited", New or the deleted text, and the two wrap together, so the
pill never covers text. Hover, keyboard focus (not a mouse click) or an open
menu shows it, so nothing moves; touch screens always show it. Keeping that room
free makes a wrapped header on a mouse screen 2–6px taller. A resolved thread's "Resolved by
…" line wraps instead of cutting the name, and it breaks inside a name with no
spaces so the name stays in its column. If a long Reopen label would squeeze
the summary, Reopen moves under it. Times and other small meta text use `foreground/60`,
which clears 4.5:1 on the grey rail. The exact edit time sits in
the "· edited" Tooltip as a plain date and time, without the board's "Edited"
prefix, because the label already says it.
`CommentComposer` takes its labels, members, length limit and error text from
the kit. It is a bordered box with the text on top and one row under
it. `look="message"` gives the box the assistant's message box look, with the
composer radius, the raised surface and a faint shadow, as the PDF annotation
and review comments use. `onChange` reports the text as it's typed, for a host
that keeps a draft. The PDF annotation composer uses it to carry a half-written
annotation between windows. The row holds the format buttons (B, I, S, code, list, and @ where people can be
mentioned) that wrap the selection in the same Markdown, Cancel on transient
composers, and the round ArrowUp send button (Check when saving an edit). The
⌘ Enter shortcut shows only in the send button's Tooltip. The button stays
hoverable while the box is empty or sending (`aria-disabled`, not `disabled`),
so the Tooltip always works. A failed send keeps the text
and shows "Not sent." with the reason, plus Retry when the host says retrying
can help. The kit has no strings of its own: the host wraps it in a
`CommentKitProvider` with its labels, time formats, names, error text,
error logging (`reportError`), confirm dialog and reaction support
(`DesktopCommentKit` on the desktop, `WebCommentKit` in the web client). An
error line under an action is an `InlineAlert` from `ui/inline-alert.tsx`. `Popover` takes an optional `open`
for callers that must close it themselves, as the reaction picker does.

`literal` is for text that is used exactly as typed, such as a replacement or
an insertion in a PDF annotation. It turns off spell checking, which is what
makes macOS swap straight quotes for curly ones and `--` for an em dash, and it
drops the Markdown format buttons. `actions` replaces Cancel and the send button
with the host's own buttons. Pass `null` when the host shows its buttons
elsewhere; with nothing left in it, the row goes away.

Live states come from the same kit. A `CommentEntry` can carry a `delivery`:
`waiting` (clock, "Waiting to send", muted body, nothing to act on) or `failed`
(muted body, a red "Not sent." line with the host's reason, Copy text, Discard
and Retry only when the host passes one). A deleted entry is a grey trash
avatar with no name or time, and `removed` reads as a moderator removal; a
host that sets `moderate` on the kit gets a "Remove…" item with a confirm on
other people's messages. A "+N" on a reaction pill counts everyone else who added
that emoji, and counts each person once. If someone takes their reaction back,
they drop out of the count, and adding it again doesn't count them twice. Each emoji keeps its own 2.5 s: another person adding the same
emoji adds to it and restarts that emoji's clock, while a reaction on a
different emoji never stretches it. It fades out at the end. `CommentScrollArea` (`comment-arrivals.tsx`) is the
scroll box for a comments or chat list: it keeps the reader's place when items
land above them (measured from the box's own top, so a banner or composer
appearing above the box doesn't move the list), and lets what the reader opens
or types grow downward instead of pushing it above the top. Only growth
below the spot the reader clicked or typed counts as theirs. For 300 ms after
a click, so does the region the clicked control names in `aria-controls`: the
replies a toggle opens above itself, or the text a quote's Show more opens.
This lasts until 1 s after the first such change, or up to 5 s while the click
hasn't changed anything yet. Changes don't start that 1 s while the section is
marked `aria-busy`, so a file group that shows a spinner first and loads slowly
still opens downward. Once the control the reader used is gone (a reply box
closed with Escape, Cancel or Send, or the Reply link that opened it), nothing
more counts as theirs. A co-author's change above that spot, a collapse, or
anything else that changes above the reader still keeps their place. If the
item it's holding disappears, it holds the next item on screen, or the control
the reader just used when nothing else is left ("Hide replies" in the last
thread). If a re-sort moves the item it holds, it holds the items that kept
their order, or the box the reader is typing in. It tints other people's new items with `bg-comment-highlight`
and a "New" badge until they have been on screen for 4 s, shows a floating
"N new" pill while they are out of view, and with `stickToBottom` follows a
chat that is scrolled to the end. `TypingLine` (`comment-presence.tsx`) is the
"is replying"/"is typing" line with avatars and three dots that stop under
reduced motion; the kit's `activity` and `presence` feed carry it. A thread
reads its own repliers with `useReplyingIn(threadId)` and chat reads
`useChatTyping()`, so someone typing never redraws the other threads. A composer
reports `onActivity` while it has text, refreshing every 2 s and stopping 6 s
after the last keystroke, on blur, send or cancel. `CommentFilterMenu`
(`comment-filter.tsx`) is the Open / Resolved / All menu with counts.
`CommentsEmpty` (`comment-empty.tsx`) is the compact `EmptyState` with the
message-bubble tile, `CommentKeys` the ⌘ ⌥ M keycaps (Ctrl Alt M off macOS)
and `CommentsFootnote` the grey note under the list for viewers.
`CommentsOfflineQueue` is the banner for comments still waiting to be sent. Mention
options show a role and a green "here now" dot: `mergeMentionPeople` lists the
people here first, then other members, then non-members.

Commented text and quotes use the comment tokens: `--comment-highlight` and
`--comment-underline` for a commented range, `--comment-active` and
`--comment-active-underline` for the open thread, and `--comment-ink` for quote
text (`bg-comment-highlight`, `text-comment-ink` and so on in Tailwind).
`commentMarkStyle()` in `ui/comments/comment-mark-styles.ts` draws the tint
with its 2px underline, and CodeMirror marks use `COMMENT_RANGE_STYLES` from
the same file. When one margin marker stands for several threads,
`commentCountBadge()` from the same file puts the count on the icon's top-right
corner. Comment and suggestion cards share `COMMENT_CARD`. A card opened from
the editor gets `highlightCard()`: it turns white with the comment border, then
fades back over three seconds, so no card stays lit. Indigo is the default; Settings › Appearance › Comment
highlight color sets `data-comment-color` on the root (`graphite`, `leaf` or
`accent`) to swap the set. Comments never use yellow or amber. `--success`
(`text-success`) is the green for a resolved check and the "here now" dot.

PDF annotations have their own tokens, so they never look like coauthor
comments. Your annotations are amber (`--annotation-ink`, `--annotation-tint`),
AI review findings violet (`--annotation-finding-ink`,
`--annotation-finding-tint`) and finished ones green (`--annotation-done-ink`,
`--annotation-done-tint`). The numbered pins on the page and in the list use
`--annotation-pin`, `--annotation-finding-pin` and `--annotation-done-pin`,
which keep white text readable on the paper in both themes. In Tailwind they are
`bg-annotation-tint`, `border-annotation-ink`, `bg-annotation-pin` and so on.
`@oleafly/preview`'s mark layer reads them through the `note`, `finding` and
`done` tones of `PdfMark`. It repaints a page only when that page's marks
change, and toggles `data-active` on the existing nodes when only the active
mark moves, so a focused pin keeps focus.

The annotation composer (`preview/PdfAnnotationComposer.tsx`) opens from the
selection row (Comment, Delete, Replace, Insert, and Comment for coauthors when
comments are open) already on the kind picked. It shows the quote and its
place in the source in an amber strip, a `SegmentedControl` to change the kind
without losing the text, the field, and for comments and regions a row of
`Chip` toggles for the requested revision. Its buttons are Discard, Save and
apply (⇧⌘↵) for the kinds that change the text, and Save (⌘↵). Discard, Esc or
a click outside closes it, and a written draft comes back from the toast's
Restore. The parts that show an annotation, the
number pill, kind tag, state badge, the change and the pin bubble, live in
`preview/annotation-parts.tsx`.

`WorkspaceBanner` from `ui/workspace-banner.tsx` takes a `tone`: `primary`,
`neutral` (grey, for offline and information notices such as unsent comments)
or `warning`.

## Assistant

The workspace assistant and the CLI agent draw the same panel, `AssistantPanel`
from `ai/AssistantPanel.tsx`. A producer hands it `AssistantLayoutParts`, and
the panel lays them out: a lane for error banners at the top of the
conversation, then a scroller with the timeline, queued messages and an end
spacer. The composer always sits at the bottom of the scroller, in a new chat
too. A ResizeObserver writes the composer's height to
`--composer-overlay-height` and the run status's height to
`--assistant-status-height`. The end spacer is the two heights plus 0.75rem, so
at the end of a conversation the last row and the run status both sit above
the composer. The run status is drawn at the top of the spacer and never pushes
rows down. The composer is an overlay, so when it grows for a moment the
conversation stays where it is. Chips, attachments, typed lines, validation and
the dictation notice all count as growth: wrap anything else that comes and goes
in the composer in `COMPOSER_EXTRA` from `ai/composer/contract.ts`. The spacer
still gets taller, so the reader can scroll to a covered row, and the next new
message scrolls clear of the composer as usual. Before the first message the scroller shows the home instead of the
timeline: `homeLead` (the mascot or the agent's logo, and the heading), then
`home` (skills and Recent chats), centred in the space above the composer, with
any queued messages under them. Notices attach to the top of the composer. The
composer is the same element before and after the first message, so the first
send keeps the draft, the caret and focus. `assistantPanelLayout(label)`
renders the panel from parts under its own section name.

Inside an agent tab the panel draws no header. It passes its `header` model, its
logo, whether it's working and its tour marks to the tab bar through
`AgentTabFrameContext` (`ai/tabs/agent-tab-frame.ts`), and the bar draws them.
Outside a tab, in a component test for example, it puts the header's actions on
a row of their own. `HeaderActions` draws every action as a muted icon button
and folds them into More from the right when the row runs short. `reserveRem`
keeps room for whatever comes before it: 8rem for a crumb, 10rem for the tabs.
`ConversationCrumb` is a title with its menu. Clicking it opens the menu, and
double-clicking it renames the conversation in place. Enter saves, Escape
cancels, and an empty or unchanged title keeps the old one. Notes uses it above
a note's message box. Every producer, the CLI agent and Notes included, passes
the same parts, and `runtime`, `phase`, `label` and `header` are required.
`agentLabel` and `agentLogo` name the model or agent in use, which is what the
Notes pill and the agent tabs show.

The assistant pane is `AgentTabsHost` from `ai/tabs/`. Its top line,
`AgentTabsBar`, is a single row that also works as the pane's drag bar. From
left to right: the sidebar toggle (only when the pane sits next to the
sidebar), the agent tabs, a + that opens a new tab, and the
active tab's actions minus its own New chat. Each tab is a rounded pill with the
provider or agent logo (a bot for a new chat) and the title, cut with an
ellipsis. A spinner replaces the logo while the agent works, and an amber dot
shows while an approval waits. The x shows on hover and on the active tab. Every
tab keeps a width between 8rem and 12rem, so its icon and title always show.
When the tabs do not fit, the row scrolls sideways with its edge fades and
brings the active tab into view, and the + stays right after it. The actions
fold into More only when even one tab and the + would no longer fit. Arrow keys, Home and End
move between tabs. Alt with an arrow moves a tab, F2 or a double-click renames
it, and Delete closes it. A right-click opens Rename, the conversation's own
items and Close tab. Closing a tab whose agent is still working asks first. The
tabs live in `useAgentTabs` (`agent-tabs.ts`), saved per project under
`oleafly.assistant.layout.<projectId>`. With no project open there's one tab,
kept in memory. `useAgentTabStatus` holds what a tab reports: running, approval,
queued and provider. `onAgentTabClosed` tells a tab's owner to release its
scope. Inside each tab, `AgentTabView` draws one `SegmentedControl` with Agent
and Diff, each with an icon. It floats centred over the top of the pane and
takes no row of its own: the conversation's banners and lanes start below it
through `--assistant-top-inset`. Diff stays turned off, with a tooltip that says
why, while the chat has no changes to show (`useTabHasChanges`), and a saved
Diff view shows Agent until the changes arrive. While the conversation's history
loads, the Diff view shows `DiffLoading` rather than its empty state. The Diff loads on first use. Only the tab on screen
carries `data-testid="research-assistant"` and the assistant's tour targets, so
tests and tours never land in a hidden tab. A hidden tab stays mounted
while it works, waits or holds a queued message, and so do the two most recent
ones. `useKeptAgentTabs` picks them with the workspace package's retention
helpers and hides them with `hiddenViewClass`. `AgentTabApprovalNotice` floats a
notice with Show when an approval waits in a tab you can't see. Show calls
`revealAgentTab(projectId, tabId)` from `reveal-agent-tab.ts`, which brings the
tab and its chat forward, and `useAssistantShown()` there says whether the pane
is on screen at all.

Agent tabs can also sit in groups, side by side or stacked. Drop a tab on the
left, right, top or bottom of a chat to split that group there. Drop it on the
middle of another group's chat or on that group's strip to move it in, or drag
it along its own strip to reorder. The two drag marks show where the tab came
from and where it will land. Nothing outside the pane
takes a drop. Split right and Split down in a tab's menu do the same without
dragging, and appear only when the group has another tab. A group never gets
narrower than 18rem or shorter than 12rem, so a drop that would go below that
isn't offered. A split with no room stays in the menu, greyed out, with its
reason under it in grey ("Widen the pane to split it" or "Make the pane taller
to split it"). Both menus take that from `useSplitChoices()` in
`layout/tab-group-room.ts` and show it with `DropdownMenuItemText`. Every group has its strip, its + and its active tab,
which keeps its Agent and Diff switch. The sidebar toggle goes on the top
left strip and the pane's actions appear once, on the top right strip. The
focused group is the one you last clicked, typed in or dropped into. New chat,
Chat history and hand-offs land there, and `activeTabId` is that group's tab.
`revealAgentTab` still shows a tab in whichever group holds it. Groups are saved
with the tabs in version 2 of the layout. With one group the pane draws what it
always did and loads no group code, since `AgentTabGroups` only loads on the
first drag or split. The shared parts are in `@oleafly/workspace`:
`tab-groups.ts` for the state, `dock.ts` for drop targets, and `GroupFrame` for
each group's strip and body and the 1px lines between groups. Startup code reads
groups through `groups.ts` only, which keeps `layout.ts` out of the startup
bundle.

One pane at a time shows the sidebar toggle: the one that touches the sidebar,
on its right, or on its left when nothing is on the right.
`useSidebarTogglePane()` in `layout/sidebar-toggle-pane.ts` names it from the
pane layout, and the editor, the PDF and the assistant each draw the toggle only
when they are it. When no pane touches the sidebar, the top bar shows it.

The sidebar slides open and shut. `useSidebarSlide` in
`layout/sidebar-slide.tsx` runs the slide from the pane group that holds the
sidebar. It animates each panel's `flex-grow` from the size the panel had to
the size the panel library gives it, so the editor and the PDF follow without
a jump. While the sidebar opens, its content keeps its full width and comes in
from the edge. When it closes, a copy of it shrinks in the same place and is
then removed. Nothing moves under reduced motion.

The editor's file tabs use the same groups. `EditorGroups` in `editor/groups/`
loads on the first drag or split, or when a project with saved groups opens.
The layout is saved per project under `oleafly.editor.groups.<project>`,
version 1. The focused group's active tab is the app's front tab, so
`activePath` and `getEditorView()` always point at the focused group. Each
other group shows its tab in a `PassiveFileEditor`: a CodeMirror view with no
linting, completion or spelling that never registers as the app's editor. A
click or focus inside it focuses its group. All editors share one
`EditorStateCache`, so a file's cursor, undo history, scroll and folds travel
with it between groups. Both panes take `groupMinimum()` and `splitRoom()` from
`layout/tab-group-room.ts`.

The assistant's tools are set in Settings > AI > Tools, and the Tools button in
the assistant's header opens that tab. `AssistantTools` in `settings/ai/` lists
them by group: a full-width search field with one switch beside it, then a card
of folding rows, one for each group, with its count and its own switch. The top
switch is on while any tool is on. Turning it off turns every tool off, and
turning it on turns them all on.

A message sent while a run is busy waits at the end of the timeline as a
dashed bubble, aligned right and at most 80% of the column wide.
`QueuedPrompts` takes `QueuedPromptView`s, each with the text, an attachment
count, a short status line and whichever actions the producer allows: Send
now, Edit, Send again and Remove. The actions are always visible. A failed
message gets a red dashed border. With more than three messages, the list
shows two plus a Show all button, and pressing it leaves focus in the
composer. The list is named by its count, each bubble by its place in the
queue, and screen readers hear when the count changes. `LazyQueuedPrompts`
only loads the list when something is queued, and the list doesn't re-render
while a reply streams in. `followUpViews` turns the built-in assistant's
follow-ups into views.

Both runtimes share one history, `ConversationHistoryDialog` from
`ai/history/`. It loads the project's built-in chats through the chats store
and its CLI sessions through `acpSessionPage`, then lists them newest first
under Today, Yesterday, Previous 7 days and Older. The merge, the grouping and
the row text live in `conversation-history.ts`. Loading, search, rename and
delete live in `use-conversation-history.ts`. A row has a speech bubble icon,
the title with its time on the right, and a muted second line with the runtime
and whatever the app knows about the conversation: the message count for a
built-in chat, or the agent and its model for a CLI session. The row open in
the current tab is tinted and carries `aria-current`. Rename and Delete show up
on hover or keyboard focus. Rename edits the title in place with
`RenameField`. Delete always asks first, and it's off while the conversation
runs. Down in the search field moves into the list. From there Up and Down move
between rows, Enter opens, F2 renames, and Delete or Backspace asks to delete.
Search matches titles of both kinds. It also matches message text, through the
chat index for built-in chats and through the messages already loaded for CLI
sessions, plus the agent's name. Opening a row calls `showConversation` on the
agent tabs, so a conversation that another tab already shows switches to that
tab. A host outside the tabs passes `onOpen`, and a linked note passes
`filter` so it lists only its own conversations.

The model picker at the start of the composer row is `AssistantModelPicker`
from `ai/model-picker/AssistantModelPicker.tsx`. Give it one `ModelPickerModel`
from `ai/assistant-contracts.ts`. The trigger shows the provider or agent logo,
the model name (cut at 14rem) and a chevron. Its tooltip is the only place with the context ring and
the usage line. That tooltip and the popup each load the first time they show.
A rail on the left holds a Favorites star, then the Oleafly providers, then the
CLI agents, each group after a divider. Search and the model list fill the
right side. An agent you can set up from
here looks like any other. One that can't run on this computer stays in the
rail at half opacity. Pick either and the list shows its set-up action instead
of models, and while Favorites is empty it lists every set-up action at once.
The list is as tall as its tallest tab, never more than 21.625rem, and keeps
that height while the popup is open, so switching tabs never moves the rail.

`builtInPickerSource(groups)` turns the configured provider groups into the
built-in source, and `useBuiltInPickerSource` keeps the same source while the
groups don't change. `pickAgent` and `pickBuiltInModel` in `runtime-pick.ts`
switch the runtime and carry the draft across. Give `pickAgent` a model id and
it also sets that model on the agent's running session.
`builtInRowControls` in `ai/composer/built-in-row.tsx` builds the rest of the
built-in row: effort, access, Plan, Web and the persona. They are all fitted
controls, so when the row runs short their labels go first, then they fold
into More controls, the persona first and access last. `effortControl` and
`accessControl` sit on `ChoicePicker`, which turns any `ChoiceItem` list into
a labelled control, an icon-only control and a submenu for More
(`choicePickerControl`). A `ChoiceItem` can carry a `marker` drawn instead of
its icon, such as a persona's swatch, a `barLabel` for the closed control, and
a `badge` at the end of its menu row, such as Default on a model's own
reasoning level. `toggleControl` is the row's on and off control: an icon and a
short label, tinted while pressed, just the icon when collapsed, and a check
item in More. `webKeyNotice` asks for a search key while Web is on and the
model has none. Give a `ChoicePicker` input a `footer` to end its menu with a
short note, for example why one mode is turned off. Give it a `card` to draw its
items as a `SegmentedControl` with a status line under it, an optional note, an
optional switch and an optional reset button. A CLI agent's reasoning control
uses one: the levels in the agent's order, "Reasoning: High", the Fast switch,
and "Use model default", which is disabled while the default is chosen. Picks
made during a turn show "Applies after this turn." and apply when it ends. The
card stays open after a pick, so Escape or a click outside closes it. All composer controls
share `COMPOSER_CONTROL` from `composer-control.ts`, and closing one of their
menus puts focus back at the end of the prompt. There's one model list,
`ModelList`. The popup uses it, and so does the older `ModelSelector` in
Settings and the Tools bar. Both load it on first open. The inline AI box uses
the assistant's `AssistantModelPicker`. The
CLI panel and Notes get the built-in groups from `useConfiguredBuiltInGroups()`
in `ai/model-picker/configured-groups.ts`. Like the assistant, it lists the
Ollama models that are installed, not the catalog's.

The popup opens on Favorites when one of them can be picked, and on the current
provider otherwise. Each row has two lines: the model name, then the provider's
small logo and name. At its right end sit a star, which adds or removes a
favorite, and the row's key number. Favorites are kept in `ai_model_favorites`
in the app config, up to 256 of them. `setAiModelFavorites` saves the state a
star should end in rather than flipping it, so two windows can't undo each
other's stars. The settings file carries them as `ai.modelFavorites`. The
Providers tab in Settings lists the ones whose provider or agent isn't set up
on this computer, so you can remove them. The first nine rows you can pick
show a number, and Command or
Ctrl with that number picks the row while the popup is open. Command-Shift or
Ctrl-Shift with Up or Down steps through the rail. A provider's older models
fold into a last row, "Legacy models", that opens in place. Models the
assistant can't use stay out of the list, except the current one: it stays,
dimmed, with its reason, and the popup opens on its provider so you can see
why. A selected model the provider no longer offers stays too. It sits last in
that provider's list with an Unavailable badge, and the trigger shows the same
`UnavailableBadge` from `ai/model-picker/model-badges.tsx`. A model you only
hid in Settings stays a plain row. A dated snapshot such as
`gpt-6-luna-2026-11-20` folds into Legacy models when the undated id is in the
list too. Typing hides the rail and ranks the models of every provider in one
list. Escape clears the search first, and the next Escape closes the popup.
The rules are in `ai/model-picker/picker-rules.ts`: `pickerModelClass` says
whether a model is current, older or left out, `pickerOrder` puts favorites
first, and `rankModelSearch` orders a search. The popup's rows are `ModelList`
with `layout="picker"`, and the older selectors keep the default detailed rows.
Inside a list, cut names, capability chips and the stars' labels all show
through one delegated tooltip, so pass `delegated` to `ModelCapabilityChips`
there.

A turn's work sits under one header line at the top of the assistant message.
While the turn runs, the line reads "Working for 12s" and ticks once a second
from a shared clock (`ElapsedTime`). The rows below it stay open, in the order
they happened. When the turn ends, the line becomes the fold "Worked for 9.6s"
with the chevron after the label. The fold starts closed and the rows move
inside it. A few things always stay outside: failed, declined and stopped
calls, research outcomes (papers, citations, compiles, inserted figures,
delegated tasks), the last finished picture, and subagents. A stopped turn
stays open while it is the latest one. Each row is a 1.5rem line with a 1.5rem
icon column and a muted label. A running call shines its label, a finished
call shows no mark, and a failed call shows a red mark and tells screen
readers the tool call failed. Use `LiveActivityRow` for the Thinking line. Its
sweep pauses off screen and holds still under reduced motion. Its `icon`
replaces the brain, as the CLI agent's starting row does with the agent's logo
and a Cancel beside it.

Each tool call is one line: a dimmed glyph for its kind, then what happened,
such as "Read main.tex" or "Searched the web for transformers". A short muted
note at the end adds a detail when one matters, such as "exit 2", "timed out"
or "Line 12". Back-to-back calls fold into one group line that says what they
did ("Read 3 files and ran 2 commands"). Failures, outcomes (papers, citations,
compiles, figures) and the agent's commentary stay on their
own lines. While a turn works, its newest calls collapse into one live row that
names the call still running. An earlier group whose call is still going, such
as a dev server, stays live as well. The live row shines until an approval is
needed, and the call waiting on it says so. The Thinking line and the live row
are the same row, so it turns from Thinking into the running call and back
without remounting. A
call you declined, dismissed or always allowed gets an "Approval resolved" row
with a gavel just before it. A call you simply approved gets no extra row. Opening a row shows the tool's own body: the command and its
output, the lines a read returned (numbered for a partial read), search matches
grouped by file, links from a web search, or the arguments a tool got. Build
rows from `ai/work/`: `toolRowModel` for labels, `planWorkRows` for the order
and the groups, and `WORK_LINE`, `WorkIcon` and `WorkChevron` for the line
itself. Their strings live in the lazy `worklog` namespace.

Pending approvals never sit in the timeline. `useApprovalStrip` in
`ai/approvals/` turns a conversation's pending requests, whether built-in, CLI
or delegated, into one approval strip for the composer's `AttachedNoticeStack`.
It shows the oldest first with a "1 of N" count. The first `decline` option and
the first `accept` option go on the strip and the rest go in its menu. While an
answer is being sent the buttons are disabled, a failed answer shows in red, and
each new request is announced once as "Needs approval". Build built-in requests
with `toolApprovalView` and CLI requests with `acpApprovalView`, and use
`ApprovalDock` for a strip outside a notice stack. The chevron opens
`ApprovalDetail`, which spells out invisible characters in amber chips and shows
the start and the end of very long text. A file change that carries its old and
new text opens with that diff showing, so the change can be read before it is
approved, and its chevron is labelled "Review change". When the summary already
names the one file in full, the card shows only the diff: no request box and no
file row. Longer paths keep the row, because the summary may be cut off. The one-line summary spells out
invisible characters too. Pass a function that focuses the composer as the
second argument: after an answer given from the strip or its menu, focus goes
back to the composer instead of dropping to the page.

Every message starts with a hidden heading that names who wrote it, so screen
reader users can jump from message to message. The footer under a message
holds its time, Copy and the message's actions. It shows on hover or focus,
and always on touch screens. When work follows the answer, or the reply can be
retried, the footer stays visible as its own row after that work. A stopped
reply shows a Stopped badge there.

While you're at the end, the conversation follows new output. A prompt you
send stays near the top of the view while the reply grows under it, and
scrolling up lets go. Page Up and Page Down in the prompt scroll the timeline
once the prompt's own text can't scroll any further that way.
`useConversationFollow` owns all of this: pass its result to `MessageList` as
`follow`, and keep one following scroller per surface. Away from the end, a
round arrow button sits just above the composer, in the primary colour. Each
conversation remembers where you were reading.

With two or more prompts and a conversation at least 40rem wide, `ChatMinimap`
draws a strip per prompt down the left edge (neighbouring prompts share one
when there are too many to fit) and lights the strips of the turns in view.
Hovering or focusing a strip previews the prompt and the start of its reply,
and the arrow keys move between strips. Clicking a strip, or the previous and
next turn buttons, puts that prompt 24px below the top. The jump keeps aiming
at it while the rows it passes get measured, so it doesn't stop short.

`ChatComposer` from `ai/composer/` is the prompt for every assistant and for
the inline AI box, where `size="compact"` keeps it two lines tall with no
resize handle. The `@`
mention, `/` command and `$` skill menus and the attachment chips load lazily,
warmed in the background and again when the prompt gets focus, so the first
paint carries none of them. A selection, quote or file attached to the prompt is
a `ComposerChip`: an icon, a name, an optional detail such as the size, and a ×
that is the only part that removes it. They wrap onto shared rows inside
`COMPOSER_ATTACHED`, with image thumbnails on a row of their own below. The
prompt is a combobox, marked expanded only
while a menu actually shows a list. Typing `$` opens the skills menu. A skill
that runs a command goes to the start of the prompt and the rest of your text
stays. When nothing matches, the menu says so, and Escape closes it until the
text changes.

The primary button sends the prompt. While a run is busy it turns into Queue,
or into Stop when the run can be stopped, with Queue beside it while there's a
draft to send. Cmd-click or Ctrl-click on Queue sends the message into the
running turn instead. After a click, Stop reads Stopping for up to 10 seconds
and then offers Stop again. If the stop request fails, Stop comes back right
away.

`ComposerContextStrip` sits under the composer and shows where the
conversation works: the project's cover and name and, in a Git project, the
branch. Items show their labels while they fit and drop to icons when space
runs short. Screen readers still get the full label. An item's `mark` takes
the place of its icon, which is how the project shows its `ProjectCoverMark`.
An item with a `menu` turns into a button that opens it. The branch opens
`BranchMenu` from `ai/composer/BranchMenu.tsx`, which won't switch branches
while an assistant runs in the project or a merge is unfinished. Pass
`workspace` to add a `WorkspaceMenu` after the project. That's where a new
chat chooses between the current checkout and a new worktree. A project
without Git offers the project folder and an own copy instead.

The CLI agent panel is `AcpWorkspaceAssistant` from `ai/acp/`. It builds its
parts in `useAcpPanelParts` (`acp-panel-parts.tsx`) and renders them through
`AssistantPanel` like the built-in assistant, so it has no header, composer or
queue of its own. `acpHeaderModel` in `acp-header.ts` builds its header.
`useAcpComposerControls` puts the agent's effort and modes in the composer row,
and `useAcpPickerSource` lists the agents in the shared picker next to the
built-in groups. The picker trigger carries the session's state in
`data-acp-status` and names it in its description, such as "Agent · ready".
While the agent starts, `AcpStartingRow` is a `LiveActivityRow` with the
agent's logo and a Cancel button beside it. Sign-in, setup and questions from
the agent are attached notices, and permission requests become the approval
strip through `acpApprovalView`. `AcpSessionStatus` shows the line under a
stopped or stuck session, with Reconnect or Disconnect.

In Notes, `NoteDock` from `notes/NoteDock.tsx` (`NOTE_LAYOUT`) lays the same
parts out at the bottom of a note, for both runtimes. The note passes what the
dock can't know through `NoteDockContext`: whether the note is view-only,
extra notices, the collapse handler and `onStatus`. Until the conversation has
messages, the dock is the composer, with History above it when the note has
saved conversations and New chat once one is open. After that a card sits
above the composer. Its 2rem header holds the conversation
crumb and a few header actions: History, New chat and
Tools for the built-in assistant, or History, New conversation, Agent setup and
Usage report for a CLI agent. The thread under the header is never taller than
45% of the window's height, and Fold conversation shrinks the card to one Show
conversation button. A view-only note, or one with no provider set up, gets a
one-line bar instead of the composer. `PromptDock` in `notes/AgentPrompt.tsx` folds the whole
dock into a pill that shows the model or agent name and logo the dock reports
through `onStatus` (from `agentLabel` and `agentLogo`), and keeps Stop on the
pill while a turn runs.

A choice of a few views that has to save room, such as the PDF review's
Preview, Diff and Both, is a `MenuSelect` from `ui/menu-select.tsx`. Only the
current choice shows: a ghost toolbar button with its icon, its label, a thin
divider and a chevron, never a primary fill. It opens a `DropdownMenu` headed by
`heading`, with one radio item per option and the same icons. An option can be
`disabled` with a `disabledReason`, shown as a second line under its label.
With `iconOnly` the label hides and the current choice becomes the button's
name and tooltip. Enter, Space and Arrow Down open it, the arrows move, and
Escape closes it and gives focus back to the button. After a pick with the
mouse the focus goes back without the keyboard focus tint. Pass `id` to focus
the button from elsewhere and `testId` for the button; each option has its own
`testId`.

A page-wide choice that also has actions, such as the keyboard profile, is one
`DropdownMenu` behind a field-shaped button, never a `Select` with a "…" button
beside it. It is laid out like the compile menu: a `DropdownMenuLabel` over each
group, radio items with the accent dot, a short note in brackets, and actions with
a 1rem icon, so their text lines up with the choices. The menu is as wide as its
button and grows to at most 18rem. On a line with tabs, the tabs are `scrollable`
and the picker never wraps: its label goes first, then the button narrows, then
the tabs scroll. `settings/shortcuts/KeymapProfileMenu.tsx` is the example.

`SegmentedControl` from `ui/segmented-control.tsx` shows one choice out of a
few as a row of segments on a muted track. It is drawn from the same
`tabsListVariants` and `tabsTriggerVariants` as `Tabs`, so a switch and the
Settings tabs look the same in both themes; never restyle one without the other. It is a radio group: the chosen
segment is checked and is the only tab stop, the arrow keys move and choose,
and Home and End jump to the ends. With `iconOnly`, each segment keeps its
label as its name and shows it in a tooltip. One option can set `iconOnly` for
itself, which wins over the control's: the preview's Logs tab drops its word in
a narrow bar this way while PDF keeps its own. The chosen segment gets the
background fill, never a ring. Sizes are `sm` (1.5rem) and `default`
(1.75rem). An option can be `disabled`, with a `disabledReason` shown in a
tooltip. It keeps `aria-disabled` instead of the native attribute, so the
tooltip still opens in every engine. It ignores clicks, leaves the tab order and
is skipped by the arrow keys, Home and End. The Diff tab and git diff tabs both take their layout pair from `useDiffLayoutControl` in `editor/diff/diff-toolbar.tsx`, Unified first, then Split. `ToolSegmentedControl` and the
other hand-built switches move onto it later.
An option can carry a `badge`, drawn after its label and kept when the control
shows only icons, and an `ariaLabel` when its name should say more than its
label. The preview's Logs tab uses both: the badge is the compile result, and
the name reads "Logs, Compiled with warnings". An option's `keys` show in its
tooltip and are set as `aria-keyshortcuts`.

`ToggleTrack` from `ui/toggle-track.tsx` is the same grey track as
`SegmentedControl`, except any number of its `ToggleTrackItem`s can be on at
once. An item that's on sets `aria-pressed` and shows a short accent bar inside
the track, under its icon. `ToggleTrackDivider` sets the last item apart. An
item that only opens a menu, like Layout, passes `toggle={false}` and never gets
the bar. The top bar's pane group is one: Editor, PDF, AI and Terminal, in the
order their columns sit in the pane layout, so moving a pane moves its button.

`Stepper` from `ui/stepper.tsx` shows where someone is in a short run of
steps, as in Generate a template. It's an ordered list of numbered marks and
labels joined by a rule. A finished step shows a tick, and with `onStepChange`
it's a button that goes back to that step. The current step has
`aria-current="step"`. Steps ahead are plain text. It has no strings of its
own, so pass `steps` and an `ariaLabel`.

`PageStepper` from `ui/page-stepper.tsx` is the page control of a paged view:
Previous, the page number as a field, "of 12" and Next, on the same pill track
as a segmented control. The field takes digits only. Enter leaves the field,
and `onCommit` runs when it loses focus, so the owner decides what a bad number
does. `shown` lists the pages on screen, such as `[2, 3]` in a two-page spread:
Previous goes to the page before the first of them and Next to the page after
the last.
`compact` leaves out the total and puts "Page 3 of 12" in a tooltip.
`pageStepperWidth(pages, total)` is the width a fitted toolbar should keep for
it, with or without the total. The focused field gets a filled background and
no border. Previous and Next show a filled circle while they can be pressed and
go plain at the first and last page.

`LevelSlider` from `ui/level-slider.tsx` picks one of a few ordered levels, such
as the reasoning effort. Its heading shows the label, the chosen level and an
optional `trailing` slot for a shortcut. The thumb moves from stop to stop
while it's dragged, and the pick is sent once, on release. The `colors`
gradient spans the whole track and the fill shows the part up to the thumb, so
each stop shows one more colour than the stop below it. At the last of three or
more stops, bubbles drift through the fill. They're left out when the system
asks for less motion.

`GitStatusGlyph` from `files/git-status-glyph.tsx` marks a changed file with a
square icon: a plus for an added file, a minus for a deleted one and a dot for
a modified one, in the colours the explorer and Source Control already use. It
is an image named by the status. The Diff tab's file headers and file tree use
it. A file header there is one toggle button over the chevron, the glyph and the
name, with Open, Copy path, Revert and the line counts beside it. A click
anywhere else on the row folds the file too, and in a narrow column the buttons
wrap to a second line instead of squeezing the name out. Lists that already show lettered `GitStatusBadge`s keep them.

`buildPathTree` from `files/path-tree.ts` turns a list of paths into nested
nodes. The caller builds each node, so the explorer keeps its own fields.
Folders sort first by default. With `listed` the given order stays, so a
folder sits where its first file appears. A file and a folder with the same
path stay apart.

A file in the Diff tab has a 2rem header, `DiffFileHeader` from
`editor/diff/changes/DiffFileHeader.tsx`, that sticks to the top of the list
while the file scrolls past. The PDF review's Changes panel uses the same header
for its file groups, with no Revert button. It holds a fold button named Expand or Collapse
and the path, the status glyph, the name and folder as a button that opens the
file, Copy path, the file's tag, a Revert or Reapply text button, and the line counts with a zero side left out unless both are zero. The tag and the button are the changed-files card's `TurnFileTag` and `RevertButton` (from `editor/diff/turn-file-action.tsx`), so they follow the card's rules and words. Right-clicking the name offers Open and the `FilePathMenuItems` actions. A body that is still loading shows grey `Skeleton` bars shaped like a diff inside a status region. Hover changes the start border colour. It is built from
`FileChangeName`, `TooltipIconButton` and `DiffStat` rather than
`FileChangeRow`, because that row's single button is its fold toggle.

The PDF review is built from the same pieces. Its Changes panel is a docked
`FloatingSidePanel` whose `toolbar` holds the turn or round under review (the
Diff tab's `TurnPicker` when the conversation has more than one turn to review),
the `DiffStat` totals, `Badge` counts of open, accepted and reverted changes, an
`InfoHint` with the keys, and a `ToolbarOverflow` row with Previous, Next,
Accept all and Revert all. Each file is a `DiffFileHeader` over its changes.
The row you're on is tinted, gets a primary start border, and alone shows
Accept, Revert (Reapply on a reverted turn change), Comment and Original. Those
are `ReviewDecisions` and `OriginalToggle` from `preview/PdfReviewBar.tsx`, the
same buttons the bar on the PDF uses. The footer is an `AttachedNoticeStack`
row that says what Send feedback will send, and the loading lines are
`LiveActivityRow`s. The marks on the page, the ticks beside the scrollbar and
the pictures under Original use the diff tokens: `diff-insert-strong` and
`diff-delete-strong` for fills, and `diff-insert-text` or `diff-delete-text`
for the change you're on and for the underlined and struck words.

The terminal dock is `TerminalDock` from `dock/`. With one terminal it draws a
slim header with the terminal's name and `TerminalActions`, which is a
`ToolbarGroup`. With two or more and room to spare, `TerminalList` takes the
right side with one row per terminal, and the terminals of a split share one
heading. `terminal-groups.ts` holds the splits, two to four terminals side by
side or stacked, and `terminal-layout.ts` keeps them per project for the
session. With Start shell with project on, the first shell starts as the
project opens, but `TerminalDock` itself only mounts the first time the
terminal is shown in that project, and then takes over the shells already
running.
`ActionOutput` from `features/actions` takes turns with the terminal in the same
place and is laid out the same way: a slim header with the run's name for one
run, and with two or more a list on the right with the buttons above it.
`TerminalRunAction` is the code block action that offers Run in terminal on a
one-line shell command in a reply.

## Shared hooks and helpers

Behaviour that several screens need lives in one place too. `useCopyStatus`
in `ui/use-copy-status.ts` copies text and shows "Copied" for a moment.
`useDismiss` in `ui/use-dismiss.ts` closes a popover or menu on an outside
click or Escape. Tauri events go through `useTauriEvent` and
`useTauriSubscription` in `src/hooks/use-tauri-event.ts`, or through
`withEventListener` in `lib/tauri.ts` when a listener only lives for one
command. `useAsyncTask`, `useDebouncedValue` and `useDocSearch` sit in the
same folder. `useOverflowing(text, watching)` in `src/hooks/use-overflowing.ts`
returns a ref and whether that element's text is cut off, sideways or by more
than a pixel at the bottom. A third argument, `"height"`, leaves out the
sideways check, which a clamped box that shrinks to fit needs because rounding
can leave its width a pixel short. It measures again when `text` changes and when the
element resizes. Resizes arrive through `watchSize` in
`ui/comments/comment-resize.ts`, which shares one `ResizeObserver` across every
element it watches. While `watching` is false, for example while a clamped text
is open, the hook keeps its last answer. `CommentQuote`, the attached notices,
the banners and the Notes tag badges use it, so reach for it before measuring
overflow by hand. `useMediaQuery` in `lib/media-query.ts` follows a CSS media
query, and `useReducedMotion` in `lib/reduced-motion.ts` follows the system's
reduced motion setting.

Key handlers go by `event.key` and need no check of their own for an input
method. When it uses a key itself, such as the Enter that confirms a Chinese
word or the Escape that drops it, that key reads as `Process` on every system,
so whatever acts on Enter or Escape ignores it. `inputMethodKeys.ts` in
`packages/preview/src` does this for every window. A shortcut such as
Ctrl+Enter keeps its name while a word is open, so a handler that has to wait
for the word checks `isComposing`. In tests, `confirmWord(field)` and
`cancelWord(field)` from `lib/test-utils.ts` send that Enter and that Escape.

A menu that floats over selected text gets its position from
`placeAboveSelection(anchor, bounds, box)` in `ui/selection-placement.ts`. The
menu goes above the selection if it fits inside `bounds` and below it if it
doesn't, and it never leaves `bounds` sideways. `useMeasuredBox` in the same
file returns a ref for the menu and the menu's size after each render.

To fit text buttons on one row before layout, `ui/text-width.ts` estimates
how wide a label renders. `textWidth(text)` counts 6.5px for a Latin character
and 11px for a Chinese, Japanese or Korean one, and `labelWidth(text)` adds a
small text button's icon and padding. The numbers assume a 16px root, so
compare them with the available width times 16 divided by the root font size.
`rootFontSize()` reads that size once for each app font size, and
`useRootFontSize()` renders again when the app applies a new one. Toolbars and
grids use these instead of calling `getComputedStyle` themselves.

For plain functions, `lib/path-utils.ts` has `basename` and `dirname` for both
slash styles, `lib/base64.ts` encodes bytes and text, `lib/format-bytes.ts`
formats sizes in base 1024 with localized units, and `formatRelativeTimeFrom`
in `lib/intl.ts` writes times such as "5 minutes ago". `lib/image-mime.ts`
knows which images LaTeX can include, `lib/local-storage.ts` reads and writes
JSON without throwing, and `lib/download-blob.ts` saves a blob as a file.
Check these before writing a helper of your own.

## No outlines

No element in any app gets a CSS `outline`, a focus ring (`ring-*`,
`focus-visible:ring-*`, `outline-*`) or a box shadow drawn as a ring. Focus
and selection show as a background tint or a border colour change. The last
rule in `src/styles/globals.css` turns outlines off everywhere. Keep it, and do
not work around it.

Keyboard focus uses the `--focus` token. Buttons, links, menu items, tabs,
options and tree rows fill with `bg-focus text-focus-foreground` on
`:focus-visible`; a base rule in `globals.css` gives every such element that
fill, so a new control gets it without extra classes. Cards, chips and other
bordered controls change their border to `border-focus`. Text fields are the
exception: a field border that lights up reads as an outline, so a field keeps
its border and shows focus with a faint tint behind the text and its caret.
The assistant's message box drops the tint too: neither its text nor its card
changes on focus, and the caret is the only sign.

Two system settings change the colours. With Windows High Contrast on
(`forced-colors: active`), focus, the highlighted menu item and the selected
option use the system's `Highlight` colours, and pressed, current or selected
tabs and rows get a `Highlight` bar on their leading edge. With increased contrast on
(`prefers-contrast: more`), muted text, borders and field edges get darker in
light mode and lighter in dark mode. Check a new pattern in both.

Each part of the window that F6 reaches is marked `data-pane` and named from
`shell.regions`. `cyclePaneFocus` in `lib/pane-focus.ts` moves between them,
so a new docked area only needs the attribute and a name.

## No side stripes

Cards, quotes, callouts, code blocks and list rows never get a coloured stripe
down one side. So no `border-l-2`, `border-s-*` or `border-l-<colour>`
utility, no `border-left` or `border-inline-start` with a colour, and no thin
bar pinned to one edge. Set the block apart with a background tint, a full
hairline border or an icon. Quotes sit on a soft tint, and the BibTeX
validator tints each finding in its level's colour from `ui/tones.ts`. A 1 px
divider between panes and a tree guide line aren't stripes, and they stay.

When a tint uses `color-mix()`, put `transparent` first:
`color-mix(in srgb, transparent 95%, var(--foreground))`. For a WebKit without
`color-mix()` the build falls back to the first colour, so the other order
paints a solid block.

## Text smoothing

On macOS, `-webkit-font-smoothing: antialiased` makes dark text on a light
background thinner and paler than the rest of the system draws it. Light text
on a dark background looks better with it. The `--font-smoothing` token picks
the right one for each surface. `:root` sets `auto` and `.dark` sets
`antialiased`. A theme preset or a custom background sets it from how light
that background is (`applyThemeCustomization` and `applyEditorColors`), each
`[data-editor-theme]` block sets the value for its own background, and the
editor and Notes code blocks read it from there. Don't set
`-webkit-font-smoothing` or the `antialiased` class anywhere else. A new
surface whose background can differ from the app's mode sets
`--font-smoothing` itself.

## Guard tests

The guards read the source files and fail when a known copy shows up.

`src/styles/no-outline-utilities.test.ts` fails on any ring or outline
utility in `src/` or `packages/`.

`src/styles/no-side-stripes.test.ts` fails on a stripe utility on the
leading edge, and on a `border-left` or `border-inline-start` with a colour in
CSS or a style object. The few that aren't stripes (the checkbox and
proofreading ticks, the carets, the table column rules and the High Contrast
bar) are listed in the file with their reasons.

`src/styles/design-system.test.ts` fails on four things: a `Loader2` or
`LoaderCircle` with `animate-spin` outside `Spinner`, the settings row class
cluster outside `SettingsRow`, a hand-written pill (a borderless
`rounded-full` with small text and a tint) outside the kit, and a `<pre>` in
a file that doesn't use `CodeBlock`. A pill that no `Badge` variant can
express, or a `<pre>` that shows logs or plain text rather than code, goes in
that file's allowlist, with the reason next to it.

`src/styles/globals.test.ts` fails on a `-webkit-font-smoothing` value or an
`antialiased` class outside the token, and on an editor theme whose smoothing
doesn't match its background.

`src/components/layout/SidebarSection.test.tsx` checks that every panel
registered in `src/contributions/tabs.tsx` renders `SidebarPanelHeader`, and
that no file other than `SidebarSection.tsx` writes its own sidebar title
style.

When a guard fails, switch the code to the primitive it names. If the
primitive can't do what the screen needs, extend the primitive and its test.
Copying its classes is the thing the guard exists to stop.
