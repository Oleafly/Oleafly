# Checkpoints

A checkpoint is a snapshot of your project folder, saved automatically after a
compile succeeds. Checkpoints are separate from Git. They never initialize a
repository, create a commit, or change a branch.

## When Oleafly saves one

Oleafly attempts a checkpoint when a compile succeeds and the project folder
differs from the current checkpoint, the one your files were last saved as or
restored to. It publishes the snapshot only when the included files can all be
read and stored. If the folder matches an older checkpoint, say after you undo
an edit, that checkpoint becomes current again and no copy is made.

The save runs on its own background task. Starting it costs the compile nothing,
because no file is read and no store is opened until after the compile has
returned its result. A new project gets its first checkpoint from its first
successful compile.

There is no queue. Compile again while a save is still running and that save
stops, so the newer state is the one recorded. Compile five times in quick
succession and you end up with one checkpoint, holding the last state.

## What a checkpoint holds

The project folder as it stands after the compile. Everything under the project
root, whether or not the document refers to it. Oleafly does
not work out which files the compiler read and keep only those.

Left out: `.git`, `.oleafly`, `node_modules`, `.quarto`, any directory
named `_minted-*` or `pythontex-files-*`, and a `<name>_files` folder
next to `<name>.qmd` or `<name>.Rmd` (Quarto writes its figures there). Build
output lives inside `.oleafly`, so the compiled PDF and the log go out with it.

A folder you opened in place follows extra rules. Oleafly also leaves out
hidden folders, `target`, `build`, `out`, `__MACOSX`, links, cloud-only files
and files over 25 MB, except the main document and files a latexmk or Typst
build read. It says how many files it skipped. Checkpoints
pause for a folder with more than 5,000 files or 512 MB.

There is nothing to configure. Checkpoints have no include list and no ignore
list. No setting in `project.json` can keep a file out of one or push a file
into one.

Every engine is covered, since a checkpoint does not depend on how the document
was built.

## When it fails

A failed checkpoint does not change a successful compile into a failure.
Oleafly reports storage problems and files it could not capture, with the
reason and a suggested next step. It does not publish an incomplete snapshot
as though every file had been saved. Settings can hide these notices.

Unicode filenames keep their original spelling, including decomposed names
created on macOS. Paths that collide after Unicode normalization or case
folding cannot share a portable checkpoint. Symbolic links, special files,
and filenames that cannot be restored across platforms also prevent capture;
rename or move the affected entries before compiling again.

Starting a newer compile cancels the older capture without an error notice.
Other internal failures are recorded in the app log.

## The Versioning window

The Versioning window contains saved checkpoints. Git history lives in Source
Control, beside the repository's branches and working-tree changes.

The window opens on the checkpoint timeline, newest on top, with the version
number, time, engine, main document, file count, and stored size. Expand an
entry to see the files it holds and their sizes. The checkpoint your files are
on has a Current tag. That's the newest one, unless you restored an older one.

Restore writes the checkpoint's files back over your current copies. A file the
checkpoint holds that you deleted afterwards comes back. A file you added after
the checkpoint was taken stays where it is, since the checkpoint says nothing
about it. `.git` and `.oleafly` are left alone. The write runs as one
transaction, so an interrupted restore rolls back instead of leaving you with
half a project. The restored checkpoint becomes current, and the timeline keeps
its order and numbers. Compiling without changes afterwards adds nothing. Your
next edit and compile make a new checkpoint at the top.

Delete removes one checkpoint, and it is always safe to do. Every checkpoint
stands on its own, and Oleafly reclaims only the stored data that no remaining
checkpoint refers to. Version numbers don't shift when you delete one. Delete
V2 and you still have V1 and V3, and the next checkpoint is V4. A number is
never given out twice.

A checkpoint can also carry a label. The pencil on an entry opens a text field
that takes up to 80 characters on one line. Saving puts the label in the entry
title and keeps the version number next to it as a small tag. Clearing the text
removes the label. Labels are part of the checkpoint record, so they survive
export and import of an encrypted archive.

An Advanced section sits below the timeline and starts collapsed. It reports
how many checkpoints exist and how much room they take. It shows where the
store lives, opens that folder, and inspects the store's SQLite catalog:
format version, lineage, table counts, and packs. Export and Import move a
complete history as an encrypted archive. Keep latest deletes every checkpoint
except the newest one and the one tagged Current, and Reset deletes them all.

The toolbar's Versioning button opens the checkpoint window. The command
palette has separate entries: "Git history" opens the Graph section in Source
Control, while "Checkpoints" opens Versioning.

<div align="center">
  <img src="assets/readme/checkpoints.png" alt="Oleafly Versioning window showing saved checkpoints with restore controls and stored files" width="100%" />
</div>
<p align="center"><em>Checkpoints give you a local recovery path without changing Git history.</em></p>

## Settings

Settings has two checkpoint switches, under Data Storage in the Local store
tab. One turns automatic checkpoints off. The other hides notices about
checkpoint storage or files that could not be captured. The storage location and the
catalog inspector are no longer in Settings. They are in the Advanced section
of the Versioning window.

## Storage

History is stored outside the project in a per-project content-addressed store
under the Oleafly data directory. Duplicate content is stored once for the same
project, so saving a large folder many times takes up little extra space.
Capture is streamed with bounded memory. A project's history can hold 4,096
checkpoints, 256 MB of file lists and 250,000 chunk references. Every file in
every checkpoint takes at least one reference. When the history is full, Oleafly
says so and saves nothing new until you delete older checkpoints. It never
deletes one by itself.

Deleting a project permanently removes its checkpoint data. Moving a project to
the Recycle Bin keeps the history recoverable. A duplicated project receives a
new identity and starts with empty history.

## Portable encrypted archives

Export and import use a password-encrypted history archive. Oleafly streams
the records through authenticated encryption, so plaintext history is never
written to a temporary file, and import verifies the complete archive before
any new record becomes visible.

An archive holds every checkpoint in full, so it can be much larger than the
history on disk. The limit is 128 GB. When a history is over it, delete older
checkpoints before you export.

An archive keeps each checkpoint's version number. Import gives a checkpoint
its number back and puts it back in its place in the timeline. If another
checkpoint already has that number, the imported one takes the next free
number and goes behind the checkpoints you already had.

Passwords are never stored, and a forgotten password cannot be recovered.
Archives written by this version use envelope version 2 with an Argon2id
derived key. Envelope version 1, which used PBKDF2, stays importable. An
archive from a newer, unsupported version is rejected before the current
history changes. A checked-in archive of each supported version is exercised by
the test suite to protect this promise.

## Compatibility

A `checkpoints` object in `project.json` no longer decides what is captured.
Oleafly keeps the field so a project written by another version survives a
round trip unchanged. Newer Oleafly versions preserve unknown fields when they
rewrite project metadata. Releases that predate the field cannot preserve what
they do not understand, so an older release that rewrites `project.json` may
drop it.
