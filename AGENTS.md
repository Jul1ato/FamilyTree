# New pages and performance

Before creating or substantially changing a page, read and follow
[the new-page performance and freshness standard](docs/runbooks/new-page-performance.md).
This applies to AI-generated pages, routes, API reads and shared page components.
Use the existing scoped query/state infrastructure, keep successful edits visible,
load current server context before editing, and measure real usable content on
desktop and mobile. Include evidence and any missed budgets in the PR; a loading
skeleton or a cached response alone is not proof of speed or freshness.

# Family-tree content updates

Follow [the sourced family-history standard](docs/runbooks/sourced-family-history.md)
when adding or correcting genealogy. A user request to update the tree authorizes
its supporting citations and History explanations; analysis alone does not.

Keep three distinct kinds of writing:
- **Family story (`persons.notes`)**: readable, humane paragraphs about the
  person's life and family. Attribute family recollections naturally. Do not add
  research logs, filenames, checksums, source inventories, audit messages or
  explanations of edits here. Do not turn uncertain evidence into certain facts
  or invent feelings and events to make a story more engaging.
- **Research & sources (`persons.research_notes`, sources and citations)**:
  preserve evidence, precise passages, accessible originals, conflicting dates,
  provisional readings and open questions. Link the actual source. Preserve
  existing research when revising the story; never silently discard it.
- **History**: always save a note explaining what changed and why, including
  small corrections, deletions, relationship edits and source-link changes.
  Include source links when available; otherwise state the actual basis.
  Related changes may share an explanation, but every change must be covered.

Medical details and their research retain their existing restricted visibility;
keep them in medical notes and medical History rather than ordinary research.
Verify that the story, research, source links and History explanations are saved
before reporting a content update complete. These rules govern genealogy data,
not unrelated software changes.
