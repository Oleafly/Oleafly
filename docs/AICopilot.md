# AI Copilot

The AI Copilot is a project-aware assistant. It is an optional layer over the
same file, compile, index, and preview operations available to the application;
it is not a second document model.

## Implemented capabilities

- Read project files and search across the active project.
- Create, edit, rename, and delete files, asking first when the approval mode
  says to.
- Compile the project, inspect logs, and extract PDF text.
- Query project structure, labels, citations, macros, and file relationships.
- Explain or repair compiler errors.
- Run a command from a reply. A one-line shell command (a `sh`, `bash`, `zsh`,
  `fish`, `shell`, `powershell` or `pwsh` block) has Run in terminal next to
  Copy. It opens the terminal and types the command into an idle terminal, or
  a new one, but doesn't press Enter, so you can check it first. Press Run in
  terminal on another block before you touch that line and the new command
  replaces it.
- Add citations, and generate or refine editable figures: TikZ in LaTeX,
  CeTZ or fletcher in Typst.
- Generate a template or figure when a configured provider supports it. For a
  template you pick the kind of document, the format and a few options such
  as page size or columns, and the request they add up to appears beside
  them as you click. On **Review** that request waits in the
  assistant's message box. Rewrite it if you like, attach a sample PDF or a
  journal's guidelines to match a look, and send it. The dialog then becomes
  a chat with the assistant: its drafts show on the left as a preview or as
  code, each one a new version, and the chat stays on the right. After a
  draft it offers next steps as buttons, and when something is up to you it
  asks with a few options to pick from. A draft that doesn't compile gets
  **Fix it** and its log. Save the template, use it right away, or start
  over. Closing the dialog while the assistant works, or before the template
  is saved, asks first, and the chat isn't kept.
- Use a hosted provider, an OpenAI-compatible endpoint, or Ollama locally.
- Use a CLI agent instead of a model. 14 are built in, **Find more agents** in
  Settings searches the ACP registry, and you can register your own.
- Work without an API key. Pick a CLI agent as the model for Tools, and Paper
  Review, inline edits, Fix with AI in the diagram composer and the citation
  scan's ranking use it when no provider is set up. Ask AI and Generators hand their prompt to the
  assistant you're using, so the CLI assistant gets it while it's the one
  open, and so does Oleafly's assistant when it has no provider and a CLI
  agent is connected. A hand-off with images still goes to Oleafly's
  assistant. Before any provider is set up, **Use a CLI agent** on the
  assistant's start screen, or in a note's assistant, switches to one.
- Select text and click **Ask AI**, or press ⌘L, to edit it in place. The box
  that opens under the selection is the assistant's message box, with the same
  model and effort pickers. Inline edits remember their own model, so switching
  it there changes nothing else. Pick an action or type what you want. A short
  edit is marked in the text, a longer one shows Original and Revised side by
  side, and typing in the box again refines it into a new version. The model also
  sees some of the text around the selection. A model on your own computer sees
  only what comes before it, because small models tend to write the text that
  comes after it a second time.
  **Find references** searches Crossref, OpenAlex, Semantic Scholar, arXiv and
  PubMed for papers on the selected text, then adds the ones you tick to your
  bibliography and cites them.
- Save edit instructions you use often, such as "Keep the original
  formatting", in Settings > AI > Instructions or with **Save instruction** in
  the **…** menu of an inline edit. They're listed under the actions in the
  inline AI box and after `/`, with the ones you use most first. Inline edits
  also follow your Custom instructions.
- Chat prompt shortcuts for **Friendly** and **Fire** paper review (mentor-style
  feedback and strict Reviewer #2 critique of the current document).
- Point at the PDF. With PDF review turned on in Settings > Appearance > PDF Preview,
  annotations made on the PDF preview go to the assistant you're using as
  chips, each written out when you send with what you asked for, the source
  file and lines checked again, the section, the quote and your comment.
  See [PDF preview](PDFPreview.md#annotations).
- Suggest the rest of a line. With AI completions turned on in Settings >
  Experimentation, a pause while typing in a LaTeX, Typst or Markdown file
  shows a continuation in dim text after the cursor. Tab accepts it, and
  typing on dismisses it. Words appear as they stream in. Typing the same
  letters keeps the rest without a new request, a backspace brings back an
  earlier suggestion, and the next one is fetched ahead so Tab shows it at
  once. Pick the model in Settings > AI Assistant > Instructions. Until
  you do, completions use the default chat model. Each request sends about
  5,000 characters before the cursor and 1,000 after it, so a fast or local
  model works best. Completions need a configured AI provider. CLI agents
  aren't used for them.

<div align="center">
  <img src="assets/readme/ai-personas.png" alt="Oleafly AI Assistant persona choices for research writing, document editing, critical review, and figure work" width="100%" />
</div>
<p align="center"><em>Choose a working role when the task calls for a different kind of help.</em></p>

## The assistant panel

The assistant button in the title bar shows and hides the panel. Its top line
holds your chat tabs. Each tab is one conversation with its own model, run,
draft and diff, and a tab keeps working while you look at another one. A tab
shows the provider's or agent's logo and the chat's title, a spinner while the
agent works, and an amber dot when it waits for your approval. Press + for a
new chat in a new tab. Double-click a tab to rename its chat, or right-click it
for Rename, Export chat, Delete chat and Close tab. Drag tabs to reorder them.
Closing a tab asks first while its agent is starting or working, or when its
message box holds something you haven't sent. The chat stays in
Chat history. Closing the last tab closes the panel too, and a new chat is
there the next time you open it. A floating assistant stays open and shows the
new chat at once. When an approval waits in a tab you can't see, a notice in the
corner offers Show. The buttons at the right end of the line are Chat history,
Float the assistant, Tools, Usage report, MCP servers and the assistant's
settings, and they fold into More when the panel is narrow. Usage report has two
tabs: Overall covers everything you have used, with filters, and Current chat
covers the conversation in front of you. When the panel sits
right next to the sidebar, the sidebar toggle is at the left end of the line.

Above the conversation, Agent and Diff switch between the conversation and the
files it changed. The switch floats at the top of the panel, and Diff turns on
once the chat has changed a file.

The message box always sits at the bottom of the panel. In a new chat, the
suggestions and your recent chats fill the space above it. Type `@` to mention
a file or folder, `$` to pick a skill, or `/` for prompts and commands. The
paperclip attaches images, PDFs and text files, and you can paste or drop them
in too. Drop a file from the file tree on the
box to mention it. The handle on top of the box resizes it, and a double click
puts it back. The strip under the box shows the project's cover and name and,
in a Git project, the branch. Click the branch to find a branch and switch to
it, or to create one. A branch that another worktree has checked out is tagged
worktree. You can't switch while an assistant is working in the project or a
merge is unfinished.

The row under the text holds the model picker, the reasoning effort and the
approval mode, then Plan, Web and the persona. Plan turns on Plan mode, and Web
lets the assistant search the web and read pages. Each stays pressed while
it's on. When the model needs a search key for that, a notice above the box
offers Add a search key. The persona menu shows up once you've made a persona
in Settings. The reasoning effort opens a slider with a stop for each level the
model takes, and its default is marked. Drag it, use the arrow keys, or press
Control-T in the message box to step to the next level. GLM-5.3 and later offer Low, High and Max, with Max as the
default. GLM-4.5 to GLM-5.2 can only turn thinking on or off. In a narrow
panel the labels drop to icons first, then whatever still doesn't fit moves
into More controls. The model picker has a rail down its left side: Favorites,
then your providers, then the CLI agents on this computer. Pick one to see its
models, or type to search every provider at once. The star on a row adds the
model to Favorites, and a provider's older models fold into Legacy models at
the end of its list. The picker's tooltip shows how much of the model's
context the chat has used. [Keyboard shortcuts](KeyboardShortcuts.md#model-picker) lists the
picker's keys.

At the right end of the row, before the paperclip, a small ring shows how much
of the model's context window the chat has used. Click it for the tokens used,
the context left, the project budget and, for a CLI agent, its plan limits. A
CLI agent shows the ring once it has reported usage.

Enter sends. While the assistant works, the send button turns into Stop, and
Queue shows up beside it once you type. A queued message waits as a dashed
bubble at the end of the conversation and goes out when the turn ends. Its
Send now, Edit and Remove buttons are always there. After you press Stop the
button reads Stopping, and if the run still hasn't stopped 10 seconds later,
it offers Stop again.

Each reply starts with the work behind it. While the turn runs, a line reads
Working for 12s and the steps appear under it as they happen: Thinking, then
one line per tool call, such as Read main.tex. When the turn ends, the line
turns into a fold, Worked for 9.6s, which starts closed. Failed and declined
calls, results such as papers, citations, compiles and figures, and subagents
stay outside the fold, so you see them without opening it. Click a line to see
what the tool returned. A checklist the assistant keeps shows as rows in the
same place, each with its state.

While a run works through a checklist or changes files, a status line sits
just above the message box. It counts the steps done, such as 2/5 done, and the
files changed so far. Hover over the file count to list them.

Hover over a reply to see its time, Copy and its other actions. Scroll up and a
round arrow button appears above the message box and takes you to the end. With two or more prompts in
a wide panel, a short strip for each prompt runs down the left edge. Point at
one to preview the prompt, or click it to jump there.

Terminal output can go into a chat too: right click the selected lines and
choose Add to chat. See [Terminal dock](General.md#terminal-dock).

## Local Ollama context

Oleafly connects through Ollama's OpenAI-compatible API. The model needs room
for the project instructions, enabled tools, conversation, and reply. A 4,096
token context can truncate even a short request with the agent tools enabled,
making a successful response appear unrelated to the question.

Start with a 16,384-token context for the agent tools. In Windows PowerShell,
quit an existing Ollama server before starting a test server with:

```powershell
$env:OLLAMA_CONTEXT_LENGTH = "16384"
ollama serve
```

Set this on the **Ollama server process**, not the Oleafly process. Longer
conversations and larger projects need more context, which uses more memory.
The OpenAI-compatible API cannot set the model's context size per request;
see Ollama's [context configuration](https://docs.ollama.com/context-length)
and [model-specific context settings](https://docs.ollama.com/api/openai-compatibility#setting-the-context-size).

## Change and approval model

- The approval mode in the message box's row decides what asks first. Ask for
  approval asks before file edits, internet access, and commands. Approve for
  me, the default, asks only before risky actions such as edits and commands.
  Full access never asks. Custom (approvals.toml) follows the project's rules.
  A deny rule in approvals.toml still refuses its tool in every mode, Full
  access included. An allow rule only takes effect in Custom.
- When the assistant needs your approval, a strip docks on top of the
  message box. It says what kind of request it is, such as Command approval or
  File change approval, and shows the command or the file on one line. When
  that line is too short for the whole command, or for what an MCP tool will
  be sent, all of it opens above the line. A command that won't run in the open
  project's own folder also shows its working directory. Decline
  skips that one step and the assistant carries on. Approve runs it. The …
  menu has Cancel, which also stops the run, and Always allow this session,
  which lets the same request through for the rest of the chat until you
  change the approval mode. Only the exact same command in the same folder
  counts as the same request, and for an MCP tool the arguments have to match
  too. With file edits and the other tools, the whole tool is let through. For
  commands and file edits in Custom mode, the menu also has Always allow in
  this project, which saves an allow rule for that tool. The
  arrow opens the whole request with hidden characters spelled out, and Review
  change opens a changed file at its first changed line. You can keep typing
  while a request waits, but nothing is sent until you answer it. Requests
  from CLI agents, subagents and apps connected over MCP use the same strip,
  one at a time, oldest first. If a CLI agent working on a task for the
  assistant asks while you can't see the chat, for example with the assistant
  closed or Notes open, a Subagent needs approval notice shows in the bottom
  right corner, and Show takes you to the chat.
- When a turn changes files, a card under the reply says how many and lists
  them, each with the lines it added and removed. Open diff in the card's
  header turns the chat's tab to its Diff. Click a file instead and the Diff
  opens at that file. The Diff shows every file of the turn in one scroll, and
  its menu switches between Latest turn and earlier turns. Its toolbar folds
  files, switches between unified and split views, wraps long lines, hides
  whitespace changes and shows a file tree. Maximize gives the whole window to
  the assistant until you restore it. Click anywhere on a file's header in the
  Diff to fold or unfold it. Right-clicking the name offers Open, Copy path,
  Copy relative path and Show in file manager, a small button beside Copy path
  opens the file, and each file's header has the same Revert or Reapply as its
  row in the card. Revert on a file, or
  Revert all in the card's header, puts back the copy from before the turn,
  and Reapply brings the turn's version back. While an agent is still working
  in the project, both wait until it finishes. Oleafly keeps the pre-turn copy
  in its own data folder, never in your project.
- With PDF review turned on in Settings > Appearance > PDF Preview, the Diff gives
  each change its own Revert or Reapply. In LaTeX a change is a word or phrase
  of prose, a command with its arguments, a formula, or a whole environment
  when its `\begin` or `\end` changed. In a `.bib` file it's a whole entry,
  and in code it's a group of lines. A change that was edited after the turn
  is marked Edited and left alone, and the others can still be reverted. A
  file with some changes reverted shows Partly reverted, and its Revert, or
  Revert all, takes out the rest. A file whose changes you all accepted in the
  PDF review shows Accepted.
- With PDF review on, **Review on PDF** in the card's header shows the turn's
  changes on the compiled PDF. You can accept, revert or comment on each one
  there, then send the assistant your feedback. See
  [PDF preview](PDFPreview.md#review-changes-on-the-pdf).
- In a shared project, the assistant's changes reach your co-authors as
  suggestions they can accept or reject. See
  [Suggestions](collaboration-server.md#suggestions).
- Always allow this session never covers a delete, a research task or a new
  note. Each one asks again unless the approval mode or a project rule lets it
  through.
- Tool results are scoped to the project and are not an authorization to read
  unrelated local files.

Plan mode (Plan in the row under the message box, or the Enable Plan Mode
slash command) makes the assistant plan first. While it is on, the assistant
can read and search the project, but no tool that writes a file, compiles, or
runs a command is offered to it. If the model calls one anyway, the call is
refused with a note telling it to put that step in the plan instead, so a
request that needs an edit or a compile still ends up in the checklist rather
than in an apology about missing tools. The switch says as much, and reminds
you that turning Plan off gives the assistant every tool directly.

While a plan waits for you, the status line above the message box reads
Awaiting approval and has Revise and Approve plan. Approve plan runs the
checklist under whatever approval mode the project already uses, so Ask for
approval, Approve for me, and Full access behave exactly as they do outside
plan mode. Revise, or anything you type while the plan is waiting, goes back as
feedback and produces a fresh plan. Turn Plan off and the pending approval is
dropped, so the next turn is a normal one. If a reply in Plan mode leaves no
new plan, a note under it says so. Replies that end with a question for you do
not get the note.

Once you approve, the line reads Approved and counts the steps as the run works
through them, and the checklist shows as rows in the reply. When every step is
done and the run has finished, the line goes away. The files the run changed
get the same card under the reply that a run without a plan gets.

## Compile errors

When a compile fails, Ask AI in the Logs view attaches the errors to the message
box. Send them as they are, or add a note first. The assistant gets each error
with the line it points to and the source around it. It makes the smallest
change that fixes each one, then compiles to check.

If errors are left, it edits and compiles again, up to four compiles in one
turn. The turn ends early when its changes fix nothing or bring back the errors
of an earlier round, and your next message goes on with whatever is left. If your
note asks for only some of the errors, the turn ends when the others are all that
is left. The limits are there for models on your own computer, where every extra
request can take a minute or more. A turn on a local model also ends when the
model repeats the same step and nothing changes, or when a single reply grows far
longer than a fix needs.

With Plan on, the assistant lists the changes first. It edits nothing until you
approve them. If the compile after that finds new errors, it fixes those in the
same turn.

## Figures

Ask for a figure in the ordinary chat. In a LaTeX project the assistant writes
it as TikZ or PGFPlots. In a Typst project it writes CeTZ, fletcher, or plain
Typst. Either way it renders the picture on its own with `preview_figure` and
looks at what came out. It keeps fixing and previewing again until the labels
stop overlapping and the spacing looks right. `insert_figure` puts the finished
picture at your cursor with a caption and a label, and `load_image` opens a
sketch you already have in the project so it can redraw it.

`preview_figure` and `insert_figure` show up in Typst projects and in LaTeX
projects whose engine can compile a figure by itself. `load_image` is there in
every project. All three are under Figures in Settings > AI Assistant > Tools, which the Tools
button in the assistant's header opens, so you can turn them off.

## Skills

Skills teach the assistant a repeatable workflow instead of leaving it to
improvise one. Oleafly ships with a research pack, and you can install more
from a domain shelf or write your own. Type `$` in the message box to pick one,
or `/skill-id` at the start of a message to use one directly.
[Skills](Skills.md) covers the format, the tiers, the phase table that routes a
research task to the right skill, and how the assistant picks one without being
told.

## Steering a running turn

A message sent while the assistant is mid turn does not have to wait for the
run to end. **Send now** on a queued message, or Command-click (Ctrl-click on
Windows and Linux) on Queue, hands it to the running turn at the next safe
point. Once it lands it appears in the conversation as a "Steered" message, and
the assistant starts a fresh reply to it. If the run finishes first, nothing is
dropped: the message goes out as the next turn and its bubble says "Sent as the
next turn".

## CLI agents

Pick a CLI agent in the model picker's rail and the panel switches to it. The
agent runs on this computer and works in the project folder. The panel itself
stays the same: the header, the message box, the queue and the approval strip
work as they do with an Oleafly model. The picker's button shows the agent's
logo and, once the agent runs, the model it uses. Point at it to see whether
the agent is ready, working or waiting for you to sign in. An agent that still
needs setup offers Install bridge or Set up in the picker instead of a list of
models, and one that can't run on this computer is dimmed in the rail. When the
agent has them, its reasoning levels, its modes and its other settings sit
next to the picker. A setting that is on or off is a toggle, and one with
choices is a small menu. The reasoning effort opens the same slider, starting
at the model's default when the agent has one, with the agent's Fast switch
under it. A level you pick while the agent works
applies when its turn ends. For Claude Code, a model that also comes with a
long context is listed once, and a **Context window** choice of 200k or 1M
tokens sits next to the effort. 1M needs a plan or key that allows long
context, and new conversations start at 200k. **Auto-compact** sets when
Claude Code or Codex summarizes a long conversation: Automatic, or at 50, 75 or
90 percent of the context window. Changing it restarts the agent and resumes
the same conversation, after the current turn if one is running.

The agent's model list is ready as soon as you open the picker, before the
agent runs. Oleafly starts the agent briefly in an empty folder to read its
models and settings, and keeps the list for half an hour. If that fails, the
list says so and offers **Retry**. Pick an Oleafly model in the same picker to go back. Your draft comes
along either way.

New conversation starts a fresh session with the agent. Chat history lists
every conversation in the project together: your chats with the Oleafly
assistant and your CLI agent sessions, newest first under Today, Yesterday,
Previous 7 days and Older. The line under each title says which assistant it
was and what's known about it, like how many messages a chat has or which model
the agent used. Search looks through titles and messages. Hover over a row to
rename it in place or delete it. From the keyboard, the arrow keys move between
rows, Enter opens one, F2 renames it and Delete deletes it. It always asks
before deleting, and for a CLI conversation it can ask the agent to delete its
own copy too. Opening a conversation shows it in the current tab, or switches
to the tab where it's already open. A conversation you start in a note linked
to the project stays in that note's Chat history. If you unlink the note, link it to
another project or delete it, its conversations move to this list. Click the
conversation's title for Fork conversation, Export conversation, Sign out and
Delete, when the agent supports them. The header also has Usage report, MCP
servers and Agent setup, which opens the agent's card in Settings.

While the agent starts, a Starting row with Cancel shows in the conversation,
and anything you send waits in the queue until the agent is ready. If the agent
asks you to sign in, a notice above the message box offers its sign-in
methods. Stop asks the agent to end the turn. An agent that ignores it gets a
line saying it hasn't stopped yet, with Disconnect, which ends the agent's
process. A conversation whose agent isn't running anymore offers Reconnect to
conversation when the agent can resume it, and a message you send there
reconnects it first. With no project open, the CLI agent
panel offers Use Oleafly Agent to go back to the built-in assistant.

Settings > AI Assistant > CLI agents also has these:

- **Show in model picker**, on each agent's card, chooses which agents the
  picker shows. Drag the handle on a card, or use Alt+Up and Alt+Down on it, to
  change their order. Hidden agents keep their conversations and settings.
- **Load my Claude Code MCP servers**, on the Claude Code card, is on by
  default. Turned off, conversations start sooner and use Oleafly's tools only.
- **Keep Oleafly responsive** gives agents and the commands they run a slightly
  lower CPU priority, so typing and compiling stay smooth. It is on by default
  and applies to agents started after the change.
- **Updates** looks up newer versions of the installed command line tools on
  npm or Homebrew when you open the page, and every hour while it stays open. It
  offers **Update**, or **Copy command** when there is no safe one-click
  command. An update only runs when you click it, and running conversations keep
  the version they started with.

## Dictation

**Dictate** in the message box turns speech into text on this computer. No
audio leaves it. The first time, Oleafly downloads the speech model chosen in
Settings > AI Assistant > Dictation: Fast (57 MB, the default), Accurate
(181 MB) or Best (547 MB). While it records, the box shows the level, the time,
**Cancel** (Escape) and **Insert text** (Enter). The text goes in at the cursor
and replaces a selection. Under **Enter while dictating** you can make Enter
send the message as well. Dictation suits prose; spoken mathematics and LaTeX
commands come out poorly. A recording stops after 10 minutes. On macOS it needs
macOS 13.3 or later and asks once for access to the microphone. **Start
dictation** in the command palette does the same, and you can give it a
shortcut in Keyboard shortcuts.

## In a note

Notes have the same assistant, docked at the bottom of each note, with the
same message box, model picker and approval strip. It can use a CLI agent as
well. Hide prompt folds it into a small pill in the corner that names the model
or agent in use, and Command-J or Ctrl-J brings it back. See
[Notes](Notes.md#the-assistant).

## Models: trust, capability data, and refresh

Every model row in Settings, the Tools bar and the inline AI box has a trust
badge. Verified means we have run the assistant on that model and a tool call
came back. Untested means the provider lists it but nobody has tried it with
the assistant yet. Blocked means someone did, it failed in a way we can put
into a sentence, and that sentence is the badge's tooltip. The chat's model
picker leaves blocked models out, except the one you're using, which stays
there dimmed with the reason. You can't pick a blocked model for the assistant.
The labels come from a catalog the app also fetches from the CDN, which is how
a model that breaks can be blocked for everyone the same day, with no release
in between. No badge at all means the provider has not listed that model since
this version of the app was installed. Refresh on the provider card fetches
the list.

Beside the badge are a few chips from the model data snapshot: the context
window in short form (128k, 1M), Vision if the model takes images, Tools if it
can call them, Reasoning for reasoning models, and Deprecated once the provider
has retired it. The snapshot is a trimmed copy of models.dev, bundled with the
app and mirrored on the CDN. The bottom of the providers tab says when it was
generated and has its own Refresh. Chips attach to a model when its list is
fetched, so after refreshing the snapshot, refresh the provider too.

A model whose data says it cannot call tools is still fine for plain chat. A
notice above the message box says "Chat only, this model cannot use tools"
while it is selected, and the request goes out with no tools declared.

Refresh on a provider card is limited to one request every thirty seconds per
provider, and closing the card does not reset that clock. Afterwards the card
says how many models were added and removed, or "No changes", and an "Updated"
stamp shows when the list was last fetched. The list also refreshes by itself
once a day when you open the card, and every time you save a key. A failed
daily attempt still counts, so a provider that is down is left alone until
tomorrow or the next launch. The Refresh button is not held back by any of that
beyond the thirty seconds. If a provider answers with something the app cannot
read, the old list stays and the card says so rather than going blank. An empty
answer leaves the list alone as well. Models you typed in by hand survive every
refresh.

If a refresh drops the model you're using, it stays selected with an
Unavailable badge, and your next message waits. Pick another model, pick the
same one again, or press Use anyway in the notice above the message box. A
model you only hid in Settings isn't affected.

The first time you send a message to an untested model with tools on, a notice
above the message box shows "Checking this model" while one short tool call
round trip runs before the real request. If a tool call comes back, the model is
marked verified on this machine and the run goes ahead. If not, the notice
shows the reason and your message stays in the box. The verdict is saved in the
app config, so the check runs once per model per machine. A model blocked this
way gets Check again in the notice, which is the way out if the failure was a
bad moment for the provider rather than the model. Chat-only models and runs
with every tool switched off skip the check.

Custom providers have an Edit action next to Remove. It opens the same dialog
used to add one, with the name and base URL filled in and the ID fixed.
Changing the base URL no longer requires re-entering the saved key: the dialog
shows a note that the key will be sent to the new address, and saving
refreshes the model list from there when it can.

## Provider and data boundary

Provider credentials are stored in encrypted app state and are never written
to project files. Hosted calls are opt-in. Local Ollama operation keeps model
traffic on the machine. The provider interface and model discovery code are
shared by the built-in assistant and figure-generation flows.

<div align="center">
  <img src="assets/readme/provider-boundaries.png" alt="Oleafly provider settings kept separate from project files" width="100%" />
</div>
<p align="center"><em>Provider connections are explicit and separate from the manuscript on disk.</em></p>

## Engineering anchors

- `packages/ai-core/`: provider interfaces and model discovery.
- `packages/ai-tools/`: tool contracts and host boundary.
- `src/lib/ai-*.ts`, `src/lib/agent-backend.ts`, and `src/store/chats.ts`: assistant orchestration and history.
- `src/components/ai/AssistantPanel.tsx` and `src/components/ai/assistant-scope.tsx`: the panel every assistant draws, and the parts each one hands it.
- `src/components/ai/composer/`, `model-picker/`, `work/`, `approvals/` and `header/`: the message box, the model picker, the work rows, the approval strip and the header.
- `src/components/ai/acp/`: the CLI agent panel. `src/components/notes/NoteDock.tsx`: the assistant in a note.
- `docs/design-system.md` (Assistant): how these pieces are built and the rules they follow.
- `src/components/ai/prompt-shortcuts.ts`: chat prompt categories (including Review).
- `src/lib/document-citation/`: paper-review prompts and document citation scan.
- `src/contributions/ai-toolsets.ts`: registered tool groups.
- `docs/mcp.md`: external-client integration using the same tool boundary.
- `src-tauri/src/skills.rs` and `src/lib/skills.ts`: skill storage, validation, and prompt wiring.
- `docs/Skills.md`: the skills format, tiers, and research-loop phase table.
