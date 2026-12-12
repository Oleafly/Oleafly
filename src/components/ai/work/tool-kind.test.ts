import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { i18n } from "@/i18n";
import enCore from "@/i18n/locales/en/core.json" with { type: "json" };
import { resetDisplayHomes, setDisplayHomes } from "@/lib/display-path";
import type { ToolEntry } from "@/store/chats";
import { liveRowLabel, toolRowModel, type WorklogT } from "./tool-labels";

const t = i18n.getFixedT("en", "worklog") as WorklogT;

type Forms = readonly [running: string, done: string, failed: string, declined: string, stopped: string];

function entry(name: string, args: Record<string, unknown> = {}, extra: Partial<ToolEntry> = {}): ToolEntry {
  return { id: `${name}-1`, name, status: "done", input: JSON.stringify(args), ...extra };
}

function forms(base: ToolEntry): string[] {
  return [
    toolRowModel({ ...base, status: "running" }, { live: true, t }).label,
    toolRowModel({ ...base, status: "done" }, { live: false, t }).label,
    toolRowModel({ ...base, status: "error" }, { live: false, t }).label,
    toolRowModel({ ...base, status: "done", approval: "rejected" }, { live: false, t }).label,
    toolRowModel({ ...base, status: "running" }, { live: false, t }).label,
  ];
}

const BUILT_IN: Array<[string, Record<string, unknown>, Forms]> = [
  ["read_file", { path: "main.tex" }, ["Reading main.tex", "Read main.tex", "Failed to read main.tex", "Declined to read main.tex", "Stopped reading main.tex"]],
  ["list_files", {}, ["Listing project files", "Listed project files", "Failed to list project files", "Declined to list project files", "Stopped listing project files"]],
  ["search_project", { query: "\\cite" }, ["Searching for \\cite", "Searched for \\cite", "Failed to search for \\cite", "Declined to search for \\cite", "Stopped searching for \\cite"]],
  ["project_map", {}, ["Mapping the project", "Mapped the project", "Failed to map the project", "Declined to map the project", "Stopped mapping the project"]],
  ["show_location", { path: "main.tex", line: 12 }, ["Showing main.tex", "Showed main.tex", "Failed to show main.tex", "Declined to show main.tex", "Stopped showing main.tex"]],
  ["write_file", { path: "main.tex" }, ["Changing main.tex", "Changed main.tex", "Failed to change main.tex", "Declined to change main.tex", "Stopped changing main.tex"]],
  ["replace_in_file", { path: "main.tex" }, ["Changing main.tex", "Changed main.tex", "Failed to change main.tex", "Declined to change main.tex", "Stopped changing main.tex"]],
  ["create_file", { path: "figures/a.tex" }, ["Creating figures/a.tex", "Created figures/a.tex", "Failed to create figures/a.tex", "Declined to create figures/a.tex", "Stopped creating figures/a.tex"]],
  ["rename_file", { from: "a.tex", to: "b.tex" }, ["Renaming a.tex to b.tex", "Renamed a.tex to b.tex", "Failed to rename a.tex", "Declined to rename a.tex", "Stopped renaming a.tex to b.tex"]],
  ["delete_file", { path: "old.tex" }, ["Deleting old.tex", "Deleted old.tex", "Failed to delete old.tex", "Declined to delete old.tex", "Stopped deleting old.tex"]],
  ["set_main_doc", { path: "main.tex" }, ["Setting the main document to main.tex", "Set the main document to main.tex", "Failed to set the main document", "Declined to set the main document", "Stopped setting the main document"]],
  ["compile", { path: "main.tex" }, ["Compiling main.tex", "Compiled main.tex", "Failed to compile main.tex", "Declined to compile main.tex", "Stopped compiling main.tex"]],
  ["get_log", {}, ["Reading the compile log", "Read the compile log", "Failed to read the compile log", "Declined to read the compile log", "Stopped reading the compile log"]],
  ["get_pdf_text", {}, ["Reading the PDF text", "Read the PDF text", "Failed to read the PDF text", "Declined to read the PDF text", "Stopped reading the PDF text"]],
  ["read_pdf_text", {}, ["Reading the PDF text", "Read the PDF text", "Failed to read the PDF text", "Declined to read the PDF text", "Stopped reading the PDF text"]],
  ["verify_pdf_pages", { pages: [1, 2] }, ["Checking PDF pages 1, 2", "Checked PDF pages 1, 2", "Failed to check PDF pages", "Declined to check PDF pages", "Stopped checking PDF pages 1, 2"]],
  ["toggle_theme", {}, ["Switching the theme", "Switched the theme", "Failed to switch the theme", "Declined to switch the theme", "Stopped switching the theme"]],
  ["update_todos", {}, ["Updating the task list", "Updated the task list", "Failed to update the task list", "Declined to update the task list", "Stopped updating the task list"]],
  ["get_todos", {}, ["Reading the task list", "Read the task list", "Failed to read the task list", "Declined to read the task list", "Stopped reading the task list"]],
  ["remember_note", {}, ["Saving to project memory", "Saved to project memory", "Failed to save to project memory", "Declined to save to project memory", "Stopped saving to project memory"]],
  ["forget_note", {}, ["Removing a project memory", "Removed a project memory", "Failed to remove a project memory", "Declined to remove a project memory", "Stopped removing a project memory"]],
  ["list_notes", {}, ["Reading project memory", "Read project memory", "Failed to read project memory", "Declined to read project memory", "Stopped reading project memory"]],
  ["spawn_agent", { task_name: "review" }, ["Starting review", "Started review", "Failed to start review", "Declined to start review", "Stopped starting review"]],
  ["send_message", { agent: "review" }, ["Messaging review", "Messaged review", "Failed to message review", "Declined to message review", "Stopped messaging review"]],
  ["send_message_to_agent", { agent: "review" }, ["Messaging review", "Messaged review", "Failed to message review", "Declined to message review", "Stopped messaging review"]],
  ["followup_task", { agent: "review" }, ["Sending a follow-up to review", "Sent a follow-up to review", "Failed to send a follow-up to review", "Declined to send a follow-up to review", "Stopped sending a follow-up to review"]],
  ["wait_agent", { ids: ["review"] }, ["Waiting for review", "Waited for review", "Failed to wait for review", "Declined to wait for review", "Stopped waiting for review"]],
  ["interrupt_agent", { agent: "review" }, ["Stopping review", "Stopped review", "Failed to stop review", "Declined to stop review", "Didn't finish stopping review"]],
  ["list_agents", {}, ["Listing agents", "Listed agents", "Failed to list agents", "Declined to list agents", "Stopped listing agents"]],
  ["close_agent", { agent: "review" }, ["Closing review", "Closed review", "Failed to close review", "Declined to close review", "Stopped closing review"]],
  ["spawn_subagents", {}, ["Starting agents", "Started agents", "Failed to start agents", "Declined to start agents", "Stopped starting agents"]],
  ["preview_figure", {}, ["Previewing a figure", "Previewed a figure", "Failed to preview the figure", "Declined to preview the figure", "Stopped previewing the figure"]],
  ["insert_figure", { path: "main.tex" }, ["Inserting a figure into main.tex", "Inserted a figure into main.tex", "Failed to insert the figure", "Declined to insert the figure", "Stopped inserting the figure"]],
  ["load_image", { path: "plot.png" }, ["Viewing plot.png", "Viewed plot.png", "Failed to view plot.png", "Declined to view plot.png", "Stopped viewing plot.png"]],
  ["literature_search", { query: "dark matter" }, ["Searching papers for dark matter", "Searched papers for dark matter", "Failed to search papers for dark matter", "Declined to search papers for dark matter", "Stopped searching papers for dark matter"]],
  ["verify_citation", { doi: "10.1000/x" }, ["Checking the citation 10.1000/x", "Checked the citation 10.1000/x", "Failed to check the citation", "Declined to check the citation", "Stopped checking the citation"]],
  ["project_library_search", { query: "lensing" }, ["Searching sources for lensing", "Searched sources for lensing", "Failed to search sources for lensing", "Declined to search sources for lensing", "Stopped searching sources for lensing"]],
  ["research_task_create", { title: "Survey" }, ["Creating the task Survey", "Created the task Survey", "Failed to create the task Survey", "Declined to create the task Survey", "Stopped creating the task Survey"]],
  ["research_task_status", { title: "Survey" }, ["Checking the task Survey", "Checked the task Survey", "Failed to check the task", "Declined to check the task", "Stopped checking the task Survey"]],
  ["list_overleaf_projects", {}, ["Listing your online projects", "Listed your online projects", "Failed to list your online projects", "Declined to list your online projects", "Stopped listing your online projects"]],
  ["import_overleaf_projects", {}, ["Importing projects", "Imported projects", "Failed to import projects", "Declined to import projects", "Stopped importing projects"]],
  ["open_overleaf_live", { project: "Thesis" }, ["Opening Thesis for live editing", "Opened Thesis for live editing", "Failed to open Thesis", "Declined to open Thesis", "Stopped opening Thesis for live editing"]],
  ["desktop_apps", { tool: "click", args: { app_name: "Safari" } }, ["Clicking in Safari", "Clicked in Safari", "Failed to click in Safari", "Declined to click in Safari", "Stopped clicking in Safari"]],
  ["load_skill", { id: "latex" }, ["Loading the latex skill", "Loaded the latex skill", "Failed to load the latex skill", "Declined to load the latex skill", "Stopped loading the latex skill"]],
  ["read_skill_file", { id: "latex", path: "SKILL.md" }, ["Reading latex/SKILL.md", "Read latex/SKILL.md", "Failed to read latex/SKILL.md", "Declined to read latex/SKILL.md", "Stopped reading latex/SKILL.md"]],
  ["list_research_roots", {}, ["Listing linked folders", "Listed linked folders", "Failed to list linked folders", "Declined to list linked folders", "Stopped listing linked folders"]],
  ["list_research_root_files", { path: "data" }, ["Listing data", "Listed data", "Failed to list data", "Declined to list data", "Stopped listing data"]],
  ["read_research_root_file", { path: "data/a.csv" }, ["Reading data/a.csv", "Read data/a.csv", "Failed to read data/a.csv", "Declined to read data/a.csv", "Stopped reading data/a.csv"]],
  ["read_note", {}, ["Reading this note", "Read this note", "Failed to read this note", "Declined to read this note", "Stopped reading this note"]],
  ["propose_note_edits", { edits: 2 }, ["Suggesting edits", "Suggested edits", "Failed to suggest edits", "Declined to suggest edits", "Stopped suggesting edits"]],
  ["search_notes", { query: "lensing" }, ["Searching notes for lensing", "Searched notes for lensing", "Failed to search notes for lensing", "Declined to search notes for lensing", "Stopped searching notes for lensing"]],
  ["list_knowledge_notes", { tag: "physics" }, ["Listing notes tagged physics", "Listed notes tagged physics", "Failed to list notes", "Declined to list notes", "Stopped listing notes tagged physics"]],
  ["read_note_by_id", { title: "Plan" }, ["Reading the note Plan", "Read the note Plan", "Failed to read the note", "Declined to read the note", "Stopped reading the note Plan"]],
  ["create_note", { title: "Plan" }, ["Creating the note Plan", "Created the note Plan", "Failed to create the note Plan", "Declined to create the note Plan", "Stopped creating the note Plan"]],
  ["related_project_files", {}, ["Listing the linked project's files", "Listed the linked project's files", "Failed to list the linked project's files", "Declined to list the linked project's files", "Stopped listing the linked project's files"]],
  ["read_related_project_file", { path: "main.tex" }, ["Reading main.tex", "Read main.tex", "Failed to read main.tex", "Declined to read main.tex", "Stopped reading main.tex"]],
  ["search_related_project", { query: "x" }, ["Searching the linked project for x", "Searched the linked project for x", "Failed to search the linked project", "Declined to search the linked project", "Stopped searching the linked project for x"]],
  ["web_search", { query: "transformers" }, ["Searching the web for transformers", "Searched the web for transformers", "Failed to search the web for transformers", "Declined to search the web for transformers", "Stopped searching the web for transformers"]],
  ["web_fetch", { url: "https://example.org/a" }, ["Opening example.org/a", "Opened example.org/a", "Failed to open example.org/a", "Declined to open example.org/a", "Stopped opening example.org/a"]],
  ["research_context", {}, ["Reading the research context", "Read the research context", "Failed to read the research context", "Declined to read the research context", "Stopped reading the research context"]],
  ["list_linked_files", {}, ["Listing linked files", "Listed linked files", "Failed to list linked files", "Declined to list linked files", "Stopped listing linked files"]],
  ["literature_arxiv_lookup", { id: "2401.00001" }, ["Looking up 2401.00001 on arXiv", "Looked up 2401.00001 on arXiv", "Failed to look up 2401.00001", "Declined to look up 2401.00001", "Stopped looking up 2401.00001 on arXiv"]],
  ["fetch_doi_bibtex", { doi: "10.1000/x" }, ["Fetching BibTeX for 10.1000/x", "Fetched BibTeX for 10.1000/x", "Failed to fetch BibTeX for 10.1000/x", "Declined to fetch BibTeX for 10.1000/x", "Stopped fetching BibTeX for 10.1000/x"]],
  ["fetch_arxiv", { id: "2401.00001" }, ["Fetching the arXiv paper 2401.00001", "Fetched the arXiv paper 2401.00001", "Failed to fetch the arXiv paper 2401.00001", "Declined to fetch the arXiv paper 2401.00001", "Stopped fetching the arXiv paper 2401.00001"]],
  ["crossref_search", { query: "lensing" }, ["Searching Crossref for lensing", "Searched Crossref for lensing", "Failed to search Crossref", "Declined to search Crossref", "Stopped searching Crossref for lensing"]],
  ["list_skills", {}, ["Listing skills", "Listed skills", "Failed to list skills", "Declined to list skills", "Stopped listing skills"]],
  ["start_run", { name: "train" }, ["Starting the run train", "Started the run train", "Failed to start the run train", "Declined to start the run train", "Stopped starting the run train"]],
  ["wait_runs", {}, ["Waiting for runs", "Waited for runs", "Failed to wait for runs", "Declined to wait for runs", "Stopped waiting for runs"]],
  ["run_status", { id: "r1" }, ["Checking the run r1", "Checked the run r1", "Failed to check the run r1", "Declined to check the run r1", "Stopped checking the run r1"]],
  ["read_run_log", { id: "r1" }, ["Reading the run log r1", "Read the run log r1", "Failed to read the run log r1", "Declined to read the run log r1", "Stopped reading the run log r1"]],
  ["cancel_run", { id: "r1" }, ["Stopping the run r1", "Stopped the run r1", "Failed to stop the run r1", "Declined to stop the run r1", "Didn't finish stopping the run r1"]],
  ["ledger_append", {}, ["Adding to the ledger", "Added to the ledger", "Failed to add to the ledger", "Declined to add to the ledger", "Stopped adding to the ledger"]],
  ["results_table", {}, ["Building a results table", "Built a results table", "Failed to build the results table", "Declined to build the results table", "Stopped building the results table"]],
  ["read_paper", { doi: "10.1000/x" }, ["Reading the paper 10.1000/x", "Read the paper 10.1000/x", "Failed to read the paper", "Declined to read the paper", "Stopped reading the paper"]],
  ["alphaxiv_paper_content", { arxiv: "2401.00001" }, ["Reading the paper 2401.00001", "Read the paper 2401.00001", "Failed to read the paper", "Declined to read the paper", "Stopped reading the paper"]],
  ["alphaxiv_search", { query: "x" }, ["Searching alphaXiv for x", "Searched alphaXiv for x", "Failed to search alphaXiv for x", "Declined to search alphaXiv for x", "Stopped searching alphaXiv for x"]],
  ["generate_artifact", { path: "figures/a.png" }, ["Creating figures/a.png", "Created figures/a.png", "Failed to create figures/a.png", "Declined to create figures/a.png", "Stopped creating figures/a.png"]],
];

const SUBJECTLESS: Array<[string, Forms]> = [
  ["read_file", ["Reading a file", "Read a file", "Failed to read a file", "Declined to read a file", "Stopped reading a file"]],
  ["search_project", ["Searching the project", "Searched the project", "Failed to search the project", "Declined to search the project", "Stopped searching the project"]],
  ["compile", ["Compiling the document", "Compiled the document", "Failed to compile the document", "Declined to compile the document", "Stopped compiling the document"]],
  ["web_fetch", ["Opening a page", "Opened a page", "Failed to open the page", "Declined to open the page", "Stopped opening a page"]],
  ["web_search", ["Searching the web", "Searched the web", "Failed to search the web", "Declined to search the web", "Stopped searching the web"]],
];

describe("toolRowModel labels", () => {
  it.each(BUILT_IN)("names %s in every status", (name, args, expected) => {
    expect(forms(entry(name, args))).toEqual(expected);
  });

  it.each(SUBJECTLESS)("drops the subject phrase of %s when there is none", (name, expected) => {
    expect(forms(entry(name))).toEqual(expected);
  });

  it("shows a command's text when settled and its program in the live row", () => {
    const command = entry("run_command", { command: "bash -lc 'pnpm test'" });
    const done = toolRowModel(command, { live: false, t });
    expect(done.label).toBe("pnpm test");
    expect(done.runningLabel).toBe("Running pnpm");
    expect(liveRowLabel(command, done, t)).toBe("Ran pnpm");
    const failed = { ...command, status: "error" as const, meta: JSON.stringify({ exit_code: 2 }) };
    expect(liveRowLabel(failed, toolRowModel(failed, { live: false, t }), t)).toBe("pnpm failed");
    const running = { ...command, status: "running" as const };
    expect(liveRowLabel(running, toolRowModel(running, { live: true, t }), t)).toBe("Running pnpm");
    const unparsable = entry("exec_command", { command: "if true; then make; fi" }, { status: "running" });
    expect(toolRowModel(unparsable, { live: true, t }).runningLabel).toBe("Running a command");
  });

  it("calls unknown tools by name with separators as spaces", () => {
    expect(forms(entry("custom_tool-name"))).toEqual([
      "Using custom tool name",
      "Used custom tool name",
      "Failed to use custom tool name",
      "Declined to use custom tool name",
      "Stopped using custom tool name",
    ]);
    expect(toolRowModel(entry("GetWeather"), { live: false, t }).label).toBe("Used GetWeather");
  });

  it("names a recorded MCP call by its tool and trails the server", () => {
    const model = toolRowModel(entry("mcp__papers__search_works"), { live: false, t });
    expect(model.label).toBe("Used search works");
    expect(model.summary).toBe("papers");
    expect(model.kind).toBe("mcp");
  });

  it("names an MCP call by its tool and trails the server", () => {
    const call = entry("mcp_ext_github_search_issues_0123456789ab", {}, {
      input: JSON.stringify({ mcp: { server: "GitHub", tool: "search_issues" } }),
    });
    const model = toolRowModel(call, { live: false, t });
    expect(model.label).toBe("Used search issues");
    expect(model.summary).toBe("GitHub");
    expect(model.source).toEqual({ key: "mcp:github", name: "GitHub" });
    expect(model.kind).toBe("mcp");
    const unnamed = toolRowModel(entry("mcp_ext_files_list_0123456789ab"), { live: false, t });
    expect(unnamed.label).toBe("Used files list");
  });

  it("adds how many more files an edit touched", () => {
    const edit = entry("Edit 3 files", {}, {
      kind: "edit",
      input: JSON.stringify({ path: "/p/a.tex", locations: ["/p/b.tex", "/p/c.tex"] }),
    });
    expect(toolRowModel(edit, { live: false, t }).label).toBe("Changed /p/a.tex +2 more");
  });

  it("hides the todo tools from the chat", () => {
    expect(toolRowModel(entry("update_todos"), { live: false, t }).hiddenInChat).toBe(true);
    expect(toolRowModel(entry("get_todos"), { live: false, t }).hiddenInChat).toBe(true);
    expect(toolRowModel(entry("read_file"), { live: false, t }).hiddenInChat).toBe(false);
  });

  it("treats a tool named like an object method as an unknown tool", () => {
    const model = toolRowModel(entry("constructor"), { live: false, t });
    expect(model.label).toBe("Used constructor");
    expect(model.kind).toBe("app");
  });
});

describe("desktop app rows by step", () => {
  function step(tool: string, args: Record<string, unknown> = {}, extra: Partial<ToolEntry> = {}): ToolEntry {
    return entry("desktop_apps", { tool, args }, extra);
  }

  it.each([
    ["start_session", {}, ["Starting desktop control", "Started desktop control", "Failed to start desktop control", "Declined to start desktop control", "Stopped starting desktop control"]],
    ["end_session", {}, ["Ending desktop control", "Ended desktop control", "Failed to end desktop control", "Declined to end desktop control", "Stopped ending desktop control"]],
    ["list_apps", {}, ["Listing apps", "Listed apps", "Failed to list apps", "Declined to list apps", "Stopped listing apps"]],
    ["list_windows", { app: "Safari" }, ["Listing windows", "Listed windows", "Failed to list windows", "Declined to list windows", "Stopped listing windows"]],
    ["get_window_state", { app_name: "TextEdit" }, ["Reading the TextEdit window", "Read the TextEdit window", "Failed to read the TextEdit window", "Declined to read the TextEdit window", "Stopped reading the TextEdit window"]],
    ["launch_app", { name: "TextEdit" }, ["Opening TextEdit", "Opened TextEdit", "Failed to open TextEdit", "Declined to open TextEdit", "Stopped opening TextEdit"]],
    ["double_click", { app: "Finder" }, ["Clicking in Finder", "Clicked in Finder", "Failed to click in Finder", "Declined to click in Finder", "Stopped clicking in Finder"]],
    ["type_text", { app: "Notes" }, ["Typing in Notes", "Typed in Notes", "Failed to type in Notes", "Declined to type in Notes", "Stopped typing in Notes"]],
    ["hotkey", { app: "Notes" }, ["Pressing keys in Notes", "Pressed keys in Notes", "Failed to press keys in Notes", "Declined to press keys in Notes", "Stopped pressing keys in Notes"]],
    ["scroll", { app: "Preview" }, ["Scrolling in Preview", "Scrolled in Preview", "Failed to scroll in Preview", "Declined to scroll in Preview", "Stopped scrolling in Preview"]],
    ["set_value", { app: "Numbers" }, ["Setting a value in Numbers", "Set a value in Numbers", "Failed to set a value in Numbers", "Declined to set a value in Numbers", "Stopped setting a value in Numbers"]],
    ["run_steps", { app: "Numbers" }, ["Running steps in Numbers", "Ran steps in Numbers", "Failed to run steps in Numbers", "Declined to run steps in Numbers", "Stopped running steps in Numbers"]],
    ["run_script", { app: "Numbers" }, ["Running a script in Numbers", "Ran a script in Numbers", "Failed to run a script in Numbers", "Declined to run a script in Numbers", "Stopped running a script in Numbers"]],
    ["get_browser_state", {}, ["Reading the browser page", "Read the browser page", "Failed to read the browser page", "Declined to read the browser page", "Stopped reading the browser page"]],
    ["browser_prepare", {}, ["Preparing the browser", "Prepared the browser", "Failed to prepare the browser", "Declined to prepare the browser", "Stopped preparing the browser"]],
    ["browser_navigate", { url: "https://example.org/docs" }, ["Opening example.org/docs", "Opened example.org/docs", "Failed to open example.org/docs", "Declined to open example.org/docs", "Stopped opening example.org/docs"]],
    ["browser_click", { url: "https://example.org/docs" }, ["Clicking on example.org", "Clicked on example.org", "Failed to click on example.org", "Declined to click on example.org", "Stopped clicking on example.org"]],
    ["browser_type", { url: "https://example.org" }, ["Typing on example.org", "Typed on example.org", "Failed to type on example.org", "Declined to type on example.org", "Stopped typing on example.org"]],
    ["browser_select", { url: "https://example.org" }, ["Choosing an option on example.org", "Chose an option on example.org", "Failed to choose an option on example.org", "Declined to choose an option on example.org", "Stopped choosing an option on example.org"]],
  ] satisfies Array<[string, Record<string, unknown>, Forms]>)("says what %s did", (tool, args, expected) => {
    expect(forms(step(tool, args))).toEqual(expected);
  });

  it.each([
    ["right_click", ["Clicking in an app", "Clicked in an app", "Failed to click in the app", "Declined to click in the app", "Stopped clicking in an app"]],
    ["get_window_state", ["Reading a window", "Read a window", "Failed to read the window", "Declined to read the window", "Stopped reading a window"]],
    ["launch_app", ["Opening an app", "Opened an app", "Failed to open the app", "Declined to open the app", "Stopped opening an app"]],
    ["press_key", ["Pressing keys in an app", "Pressed keys in an app", "Failed to press keys in the app", "Declined to press keys in the app", "Stopped pressing keys in an app"]],
    ["browser_navigate", ["Opening a page", "Opened a page", "Failed to open the page", "Declined to open the page", "Stopped opening a page"]],
    ["browser_type", ["Typing on a page", "Typed on a page", "Failed to type on the page", "Declined to type on the page", "Stopped typing on a page"]],
  ] satisfies Array<[string, Forms]>)("drops the app or site from %s when the call does not name one", (tool, expected) => {
    expect(forms(step(tool))).toEqual(expected);
  });

  it("names the app it opens, by its name before its bundle id", () => {
    const label = (args: Record<string, unknown>) => toolRowModel(step("launch_app", args), { live: false, t }).label;
    expect(label({ name: "TextEdit", bundle_id: "com.apple.TextEdit" })).toBe("Opened TextEdit");
    expect(label({ bundle_id: "com.apple.TextEdit" })).toBe("Opened com.apple.TextEdit");
    expect(toolRowModel(step("browser_prepare", { name: "oleafly" }), { live: false, t }).label).toBe("Prepared the browser");
    expect(toolRowModel(step("click", { name: "Save" }), { live: false, t }).label).toBe("Clicked in an app");
  });

  it("trails the app or site only when the label does not already name it", () => {
    const summary = (tool: string, args: Record<string, unknown>, extra: Partial<ToolEntry> = {}) =>
      toolRowModel(step(tool, args, extra), { live: false, t }).summary;
    expect(summary("list_windows", { app: "Safari" })).toBe("Safari");
    expect(summary("get_browser_state", {}, { meta: JSON.stringify({ url: "https://example.org/a" }) })).toBe("example.org");
    expect(summary("click", { app: "Safari" })).toBeUndefined();
    expect(summary("list_apps", {})).toBeUndefined();
    expect(summary("click", {})).toBeUndefined();
  });

  it("names the site a browser step reported once it settles", () => {
    const click = step("browser_click", {}, { meta: JSON.stringify({ url: "https://docs.example.org/guide" }) });
    expect(toolRowModel(click, { live: false, t }).label).toBe("Clicked on docs.example.org");
    expect(toolRowModel(click, { live: false, t }).subjects).toEqual(["docs.example.org"]);
  });

  it("keeps the general wording for a step it does not know", () => {
    expect(toolRowModel(step("drag", { app_name: "Safari" }), { live: false, t }).label).toBe("Used Safari");
    expect(toolRowModel(step("drag"), { live: false, t }).label).toBe("Used desktop apps");
    expect(toolRowModel(entry("desktop_apps"), { live: false, t }).label).toBe("Used desktop apps");
  });

  it("reads the step of a CLI agent's call to the desktop apps server", () => {
    const acp = (title: string, input: Record<string, unknown>): ToolEntry => ({
      id: "acp-1",
      name: title,
      kind: "other",
      status: "done",
      input: JSON.stringify(input),
    });
    expect(toolRowModel(acp("mcp__oleafly-desktop-apps__desktop_apps", { tool: "list_apps" }), { live: false, t }).label).toBe(
      "Listed apps",
    );
    expect(toolRowModel(acp("mcp__oleafly-desktop-apps__desktop_apps", { tool: "click" }), { live: false, t }).label).toBe(
      "Clicked in an app",
    );
    expect(toolRowModel(acp("oleafly-desktop-apps/type_text", {}), { live: false, t }).label).toBe("Typed in an app");
    expect(toolRowModel(acp("Click the Save button", { server: "oleafly-desktop-apps", tool: "click" }), { live: false, t }).label).toBe(
      "Click the Save button",
    );
  });
});

describe("CLI agent rows by kind", () => {
  function acp(title: string, kind: string, input: Record<string, unknown> = {}, extra: Partial<ToolEntry> = {}): ToolEntry {
    return { id: `${kind}-1`, name: title, kind, status: "done", input: JSON.stringify(input), ...extra };
  }

  it.each([
    ["Read main.tex", "read", { path: "/p/main.tex" }, "Read /p/main.tex"],
    ["Edit main.tex", "edit", { path: "/p/main.tex" }, "Changed /p/main.tex"],
    ["Delete old.tex", "delete", { path: "/p/old.tex" }, "Deleted /p/old.tex"],
    ["Move a", "move", { from: "/p/a.tex", to: "/p/b.tex" }, "Moved /p/a.tex to /p/b.tex"],
    ["grep", "search", { query: "\\cite", folder: "src" }, "Searched for \\cite in src"],
    ["grep", "search", { query: "\\cite" }, "Searched for \\cite"],
    ["Web search: transformers", "search", { query: "transformers" }, "Searched the web for transformers"],
    ["Run tests", "execute", { command: "pnpm test" }, "pnpm test"],
    ["Fetch", "fetch", { url: "https://example.org/page" }, "Opened example.org/page"],
  ])("labels %s (%s) by kind and subject", (title, kind, input, label) => {
    expect(toolRowModel(acp(title, kind, input), { live: false, t }).label).toBe(label);
  });

  it("keeps the agent's own title, as written, when no subject can be read", () => {
    expect(toolRowModel(acp("Read E2E evidence", "read"), { live: false, t }).label).toBe("Read E2E evidence");
    expect(toolRowModel(acp("run_my_custom thing", "other"), { live: false, t }).label).toBe("run_my_custom thing");
    expect(toolRowModel(acp("Planning", "think"), { live: false, t }).kind).toBe("thought");
    expect(toolRowModel(acp("", "other"), { live: false, t }).label).toBe("Used a tool");
  });

  it("maps the research MCP server's tools to their own rows in every naming shape", () => {
    const query = { query: "dark matter" };
    expect(toolRowModel(acp("mcp__oleafly-research__literature_search", "other", query), { live: false, t }).label).toBe(
      "Searched papers for dark matter",
    );
    expect(toolRowModel(acp("oleafly-research.search_project", "other", query), { live: false, t }).label).toBe(
      "Searched for dark matter",
    );
    expect(toolRowModel(acp("oleafly-research::research_context", "other"), { live: false, t }).label).toBe(
      "Read the research context",
    );
    expect(toolRowModel(acp("read_file (oleafly-research MCP Server)", "other", { path: "a.tex" }), { live: false, t }).label).toBe(
      "Read a.tex",
    );
    expect(
      toolRowModel(acp("Use tool", "other", { server: "oleafly-research", tool: "list_skills" }), { live: false, t }).label,
    ).toBe("Listed skills");
    expect(toolRowModel(acp("oleafly-research_research_context", "other"), { live: false, t }).label).toBe(
      "Read the research context",
    );
    expect(toolRowModel(acp("oleafly-research_verify_citation", "other"), { live: false, t }).kind).toBe("citation");
    expect(toolRowModel(acp("oleafly-desktop-apps/click", "other"), { live: false, t }).kind).toBe("apps");
    expect(toolRowModel(acp("oleafly-desktop-apps_click", "other"), { live: false, t }).kind).toBe("apps");
    const other = toolRowModel(acp("mcp__github__search_issues", "other"), { live: false, t });
    expect(other.label).toBe("Used search issues");
    expect(other.source?.name).toBe("github");
  });
});

describe("row status", () => {
  const read = entry("read_file", { path: "a.tex" });

  it.each([
    ["an error", { output: JSON.stringify({ error: "No project open" }) }],
    ["isError", { output: JSON.stringify({ isError: true, content: [] }) }],
    ["a non-zero exit_code", { meta: JSON.stringify({ exit_code: 2 }) }],
    ["a non-zero exitCode", { meta: JSON.stringify({ exitCode: 1 }) }],
    ["timed_out", { meta: JSON.stringify({ timed_out: true }) }],
    ["timedOut", { meta: JSON.stringify({ timedOut: true }) }],
    ["success false", { output: JSON.stringify({ success: false }) }],
    ["an error status", { status: "error" as const }],
  ])("fails a row from %s", (_reason, extra) => {
    expect(toolRowModel({ ...read, ...extra }, { live: false, t }).status).toBe("failed");
  });

  it("declines, stops and settles by the entry's own facts", () => {
    expect(toolRowModel({ ...read, approval: "rejected" }, { live: false, t }).status).toBe("declined");
    expect(toolRowModel({ ...read, approvalOutcome: "declinedAlways" }, { live: false, t }).status).toBe("declined");
    expect(toolRowModel({ ...read, interrupted: true }, { live: false, t }).status).toBe("stopped");
    expect(toolRowModel({ ...read, status: "running" }, { live: false, t }).status).toBe("stopped");
    expect(toolRowModel({ ...read, status: "running" }, { live: true, t }).status).toBe("running");
    expect(toolRowModel(read, { live: false, t }).status).toBe("done");
  });

  it.each([
    ["wait_agent", { status: "failed", id: "a" }],
    ["close_agent", { status: "failed" }],
    ["research_task_status", { status: "failed", title: "Survey" }],
    ["import_overleaf_projects", { imported: ["a"], failed: ["b"] }],
  ])("keeps %s done when its subject failed", (name, output) => {
    expect(toolRowModel(entry(name, {}, { output: JSON.stringify(output) }), { live: false, t }).status).toBe("done");
  });

  it("makes failed, declined and stopped rows stand alone and outcomes stay outside groups", () => {
    expect(toolRowModel({ ...read, status: "error" }, { live: false, t }).standalone).toBe(true);
    expect(toolRowModel({ ...read, interrupted: true }, { live: false, t }).standalone).toBe(true);
    expect(toolRowModel(read, { live: false, t }).standalone).toBe(false);
    expect(toolRowModel(entry("literature_search", { query: "x" }), { live: false, t }).standalone).toBe(true);
    expect(toolRowModel(entry("compile"), { live: false, t }).standalone).toBe(true);
  });

  it("explains an unsuccessful command in its trailing summary only", () => {
    const run = entry("run_command", { command: "pnpm test" });
    expect(toolRowModel(run, { live: false, t }).summary).toBeUndefined();
    expect(toolRowModel({ ...run, status: "error", meta: JSON.stringify({ exit_code: 2 }) }, { live: false, t }).summary).toBe("exit 2");
    expect(toolRowModel({ ...run, status: "error", meta: JSON.stringify({ timed_out: true }) }, { live: false, t }).summary).toBe(
      "timed out",
    );
    expect(toolRowModel({ ...run, approval: "rejected" }, { live: false, t }).summary).toBe("declined");
    expect(toolRowModel({ ...run, interrupted: true }, { live: false, t }).summary).toBe("stopped");
  });

  it("summarises a partial read, a paper search and a compile", () => {
    const partial = entry("read_file", { path: "a.tex" }, { meta: JSON.stringify({ offset: 12, lines_returned: 29, total_lines: 400 }) });
    expect(toolRowModel(partial, { live: false, t }).summary).toBe("Lines 12 to 40");
    const whole = entry("read_file", { path: "a.tex" }, { meta: JSON.stringify({ offset: 1, lines_returned: 40, total_lines: 40 }) });
    expect(toolRowModel(whole, { live: false, t }).summary).toBeUndefined();
    const papers = entry("literature_search", { query: "x" }, { output: JSON.stringify({ results: [{ title: "A" }, { title: "B" }] }) });
    expect(toolRowModel(papers, { live: false, t }).summary).toBe(enCore.toolActivity.summary.papers_other.replace("{{count}}", "2"));
    expect(toolRowModel(entry("compile"), { live: false, t }).summary).toBe(enCore.toolActivity.summary.compileSucceeded);
  });

  it("reads a compile's outcome from its result, not only the call's status", () => {
    const reason = "The command-line tool isn't available.";
    const skipped = toolRowModel(entry("compile", {}, { output: JSON.stringify({ ok: false, skipped: reason }) }), {
      live: false,
      t,
    });
    expect(skipped).toMatchObject({ status: "done", label: "Skipped compiling the document", summary: reason });
    const skippedQuietly = toolRowModel(entry("compile", {}, { output: JSON.stringify({ skipped: true }) }), {
      live: false,
      t,
    });
    expect(skippedQuietly.summary).toBe(enCore.toolActivity.summary.compileSkipped);
    const failed = toolRowModel(entry("compile", {}, { output: JSON.stringify({ ok: false, has_pdf: false }) }), {
      live: false,
      t,
    });
    expect(failed).toMatchObject({
      status: "failed",
      label: "Failed to compile the document",
      summary: enCore.toolActivity.summary.compileFailed,
    });
    const revertSkips = toolRowModel(entry("compile", {}, { output: JSON.stringify({ ok: true, skipped: [] }) }), {
      live: false,
      t,
    });
    expect(revertSkips).toMatchObject({ status: "done", summary: enCore.toolActivity.summary.compileSucceeded });
  });
});

describe("home paths in labels", () => {
  beforeEach(() => setDisplayHomes(["/Users/ada"]));
  afterEach(() => resetDisplayHomes());

  it("shows the home folder as ~", () => {
    expect(toolRowModel(entry("read_file", { path: "/Users/ada/paper/main.tex" }), { live: false, t }).label).toBe(
      "Read ~/paper/main.tex",
    );
  });
});
