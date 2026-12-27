# review.json

Text fields accept Markdown. Write for someone who knows the product but has not seen this code: plain words, the behavior before the mechanism, one idea per sentence. Name a function only when the reader has to find it.

Every `at` has to point into the diff, because the page can only open lines that it has. When the proof is in a file that did not change, name that file in the text.

```jsonc
{
  // What the change makes possible or fixes, not how. The original title is shown below it.
  "title": "Let owners correct a shared artifact without changing its link",
  // Two or three sentences. A reader who stops here knows what merging does.
  "summary": "…",

  "attention": [
    {
      "ask": "decide", // decide | check | know
      "title": "Every earlier revision stays public",
      "body": "Two to four sentences: what happens, and why it matters.",
      "at": { "file": "README.md", "line": 87, "end": 90, "side": "new" } // end and side are optional
    }
  ],

  // Optional. Files are in <workdir>/media. A label is needed when there is more than one shot.
  "media": [
    {
      "title": "The artifact list",
      "caption": "What to notice.",
      "shots": [
        { "file": "media/1.png", "label": "Before", "alt": "What the picture shows" },
        { "file": "media/5.png", "label": "After", "alt": "…" }
      ]
    }
  ],

  // Optional. Mermaid.
  "diagrams": [{ "title": "Publishing a revision", "caption": "What to see in it.", "mermaid": "sequenceDiagram\n  …" }],

  // Optional. What users or callers notice.
  "behavior": [{ "before": "…", "after": "…" }],

  // The order is the reading order.
  "groups": [
    {
      "title": "Store more than one revision per artifact",
      "area": "Database",
      "level": "close", // close | look | skim
      "reason": "Undoing a migration takes another migration.", // a sentence that explains the level
      "description": "What this group is for, in one to three sentences.",
      "diagram": { "title": "…", "mermaid": "…" }, // optional
      "parts": [
        { "title": "The migration", "description": "What to look for in this code.", "hunks": ["F6", "F9.2"] }
      ],
      "notes": [{ "at": { "file": "…", "line": 10 }, "body": "Shown under that line." }] // optional
    }
  ],

  // Optional. Statements of the author that a reviewer would rely on.
  "claims": [
    { "claim": "Two revisions at once both succeed.", "verdict": "confirmed", "evidence": "…", "at": { "file": "…", "line": 90 } }
  ],

  // Optional.
  "danger": {
    "door": "One-way or two-way, and what undoing it takes beyond a revert.",
    "blastRadius": "What breaks, and who notices, if the change is wrong. Names, not a size.",
    "deploy": "Steps beyond merging, and their order. Leave it out when there are none."
  },

  // A complete replacement for the request's description. See below.
  "description": "…"
}
```

## attention

What the reader must not miss, most important first. This is the part that they read even when they read nothing else.

- **decide**: the code works as written, and a person has to agree that this is what they want. A new public API, a product rule, a trade-off, a dependency, a change in who can do what.
- **check**: a mistake here would be expensive, or you found something that looks wrong or that nobody has tested. Say what you did check.
- **know**: a consequence that will surprise someone later.

Three to six items suit most requests. A small change can have none, and then the list is empty. Leave out style, naming, and anything that a linter reports. Use an earlier review comment only when it is still open. For a request that is already merged, the same items say what to follow up on.

The page shows up to sixteen lines of code beside each item, so point `at` to the lines that prove it.

## media

The fastest answer to "what is this?", so it comes before everything except the summary. Pair a **Before** with an **After** of the same screen, as close in size as you have. When the two show different sizes or states, the caption says so. An entry has one to three shots. Use a video for motion or a flow, and a picture for everything else. One to three entries are enough: choose the screens that changed most, and leave out near duplicates. Each caption says what to notice, not what the picture is.

## groups

A group is a step that a developer would name when explaining the change, not a folder. Put the foundation before the code that depends on it: schema, then logic, then API, then interface, then tests. Two changes that could have been two requests are separate groups. Mention it in `attention` when one of them would be easy to miss.

`area` is the concern: Database, Authentication, Authorization, API, Configuration, Background jobs, Web interface, Tests. Configuration belongs to the concern that it configures, so a session lifetime is Authentication. Use another short name when none of these fits.

`level` tells the reader how to spend their time:

- **close**: a mistake is hard to undo or hard to notice. Permissions, deleting data, migrations, money, concurrency, secrets, a contract with other systems.
- **look**: ordinary product code. Skimming the shape is enough.
- **skim**: generated files, lockfiles, renames, formatting, and tests that match the change.

Be strict with **close**. When everything needs close reading, the page has not helped, and a change without any close group is a good result. Split a file between groups when only a few of its hunks deserve it.

A file id such as `F6` places all its hunks, and it is the only way to place a file without any, such as a picture or a pure rename. Every hunk belongs to exactly one part. Up to eight groups stay readable, even for a very large request; use parts for the detail.

## diagrams

Draw what prose cannot show at a glance: who calls whom, the states of a thing, how tables relate, how data moves. Leave the diagram out when the change has no such shape. Up to about ten nodes stay readable. Show how it works after the change, with names that the reader meets in the text. Put labels with brackets or punctuation in quotes: `A["save (draft)"]`.

## claims

- **confirmed**: you saw it in the code, or you ran it. Leave `at` out when the proof is that something is absent or did not change, and say in `evidence` how you looked.
- **partly**: true with an exception, which `evidence` names. Add it to `attention` when the exception matters to someone.
- **contradicted**: the code does something else. Always add it to `attention`.
- **unverified**: nobody can tell from here.

## description

Text that the author could paste in place of the original, so write it as the author would. Follow the structure that the project's descriptions have. Keep the author's reasons, linked issues, and pictures. Drop what bots added. State what you found to be wrong correctly, and keep what only the author can know, such as what they tested, as their statement.
