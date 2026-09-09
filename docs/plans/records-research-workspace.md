# Records: an evidence-led AI research workspace

Status: implementation underway, 2026-09-09. The first implementation is on `codex/records-research-workspace`; flagship completion and external validation remain outstanding. See the [implementation ledger and rollout runbook](../runbooks/records-research.md) for what is built, tested, and still required.

This replaces the conversational plan. It incorporates the verification and relative-search goals in `archive-verification-pass.md`; that document's historical production counts are not current measurements.

Companion: [Technical implementation plan](records-technical-implementation.md). This document defines product requirements and quality gates; the companion organizes the architecture and build sequence. Technical details here are constraints and initial defaults, not a requirement to reproduce today's interface.

**Executive decision:** build an AI researcher that produces inspectable, sourced family branches. Its core is reliable retrieval, independent document reading, joint family hypotheses, targeted follow-up searches, and dependency-aware approval. Establish one excellent Dutch workflow first, then complete the advanced reconstruction and comparative-validation stage; the first release is not the end goal. Maintain a measured improvement program for models and data coverage. World leadership is the ambition; the acceptance evidence is faster correct research, reliable relationships, and superior results against declared competitors on declared tasks.

## 1. Product outcome and boundaries

Make Dutch family research the flagship experience: ask a question, discover relevant documents, compare evidence, and approve a sourced conclusion. Optimize for correctly resolved questions and time to a verified discovery. Record count, AI activity, and generated prose are diagnostic metrics, not success measures.

Decisions confirmed with the user: full reinvention delivered in stages; Dutch-first; visual workspace with contextual AI; autonomous research within a budget; explicit approval of tree changes; balanced default research with deliberate deep mode; open sources and commercial partnership work in parallel.

The first complete release must answer three questions well:

- Who were this person's parents?
- Does this record describe this person or a namesake?
- Which source supports or contradicts this birth, marriage, or death fact?

The defining demonstration: search a deceased ancestor, find a marriage record, identify the spouses and parents, compare the household with the tree, inspect the original, and approve a coherent set of sourced changes. Include a competing candidate so the demonstration proves discrimination rather than just successful search.

Initial boundaries: civil and church birth/baptism, marriage, and death/burial records; existing uploads; NL/EN interface. Preserve other existing record types, but defer new advanced notarial analysis, automatic tree merging, unrestricted web crawling, and global collection expansion. Do not promise access to records unavailable through permitted sources.

These boundaries define the first release, not the final ambition. The flagship is a system that reconstructs supported family branches across documents and helps researchers resolve difficult identities. Dutch-first establishes a demanding, testable specialty before expanding region by region. An eventual worldwide claim requires evidence across those regions; excellence on Dutch records alone cannot establish it.

### Competitive baseline and the intended advantage

The following are documented capabilities as of this review, not independently measured competitor accuracy. Do not infer that an undocumented capability is absent.

| Product | Documented baseline | Implication for this product |
| --- | --- | --- |
| MyHeritage | Automatic record matching with name variants and cross-language matching; Scribe AI transcribes, translates, and interprets documents. | Matching, multilingual assistance, and document explanation are baseline expectations. [Matching](https://www.myheritage.com/help/en/articles/12852518-what-is-record-matching), [Scribe AI](https://blog.myheritage.com/2026/03/introducing-scribe-ai/) |
| FamilySearch | AI-supported full-text discovery and research assistance that surfaces opportunities to extend a tree. | Natural-language search and tree-extension suggestions are baseline expectations. [Full-text search](https://www.familysearch.org/en/search/full-text/), [AI developments](https://www.familysearch.org/en/blog/ai-developments-genealogy) |
| Ancestry | AI handwriting transcription and full-text search. | A large archive plus searchable document text is a serious benchmark, not a feature gap we can assume. [Transcription](https://www.ancestry.ca/c/ancestry-blog/ancestry-news/document-transcription-feature), [Full-text search](https://www.ancestry.com/c/ancestry-blog/ancestry-news/ancestry-uses-science-and-ai-resources-to-transcribe-historical-documents?geo-lang=sv-XX) |

The proposed advantage is the complete journey: a question becomes a tested family hypothesis, the decisive source passage is one click away, and approved findings become a coherent branch without repetitive data entry. Measure that advantage instead of claiming uniqueness from a feature list.

### Required competitor capabilities, with an AI-led improvement

**Feature parity is a requirement, not an optional follow-up.** The complete Records product must cover every capability below. The build stages sequence delivery; they do not remove requirements. Parity concerns historical-record research and its tree-building workflow. DNA laboratory services and unrelated photo-entertainment products are separate product areas.

This is a functional requirements matrix informed by documented products, not a claim that every competitor has every row. Existing related-record discovery, instant discoveries, source comparison, and tree checking must be treated as baseline capabilities. [MyHeritage Record Detective](https://www.myheritage.com/help/pt-BR/articles/12852515-o-que-e-o-record-detective), [Instant Discoveries](https://www.myheritage.com/help/en/articles/12852013-how-do-i-receive-instant-discoveries), [FamilySearch Source Linker](https://www.familysearch.org/en/help/helpcenter/article/using-source-linker-to-attach-sources), [Ancestry tree checking](https://www.ancestry.com/c/ancestry-blog/pro-tools-dna-matches?geo-lang=en&language=en_US)

| ID | Baseline required in Records | Intended improvement through AI | Completion evidence |
| --- | --- | --- | --- |
| R01 | Collection catalog and broad record discovery | Route a research question to the relevant collections, periods, jurisdictions, and access paths. | Show consulted and unsearched collections, access status, and useful coverage gaps. |
| R02 | Advanced search, filters, exact/fuzzy matching, sorting, pagination | Translate ordinary language into editable search constraints; adapt variants and relatives after observing results. | Manual and natural-language searches share the same state; a user can inspect and change every constraint. |
| R03 | Full-text search and image-only collection browsing | Find relevant passages and guide bounded examination of unindexed registers using available catalog information. | Retrieve beyond name indexes; make missing digitization and partial page coverage explicit. |
| R04 | Automatic record hints | Prioritize findings by evidence, the user's research goal, and what they add or correct. | Useful findings reach the right person/question without repeated irrelevant hints. |
| R05 | Related-record discovery | Follow leads across several documents while testing whether they concern the same family. | Connect a record chain and retain competing identities rather than simply recommending similar pages. |
| R06 | Tree-to-tree matching and external family profiles | Compare accessible tree claims and trace their underlying sources, identifying copied assertions and conflicts. | Treat an unsourced external tree as a lead; no inferred access to private trees or automatic imported ancestry. |
| R07 | Original-record viewer, transcription, and translation | Read difficult documents, explain roles and terminology, and link conclusions to source passages. | Multi-page review with critical-field uncertainty and recoverable original wording. |
| R08 | Source linking and side-by-side comparison | Prepare field-level changes and relationship assignments with reasons and alternatives. | Every accepted fact/link retains its evidence; comparisons stay correct when the selected person changes. |
| R09 | Add a household or discovered family | Produce a coherent proposed branch with duplicate checks and selective approval. | Add several related people and sources through one understandable review, with no repeated manual copying. |
| R10 | Cross-language and historical-name matching | Combine locale-aware names, patronymics, aliases, historical places, and family context. | Evaluate on language/era-specific cases; a name translation alone never establishes identity. |
| R11 | Person timeline and place-based research | Surface missing events, suspicious overlaps, movements, and nearby relevant jurisdictions. | Show dated source-backed events and uncertain places; no invented movements or precise locations. |
| R12 | Duplicate, inconsistency, and missing-source checks | Investigate flagged problems and offer sourced resolutions, not only warnings. | Distinguish a real contradiction from approximate dates, registration delays, remarriage, or reused names. |
| R13 | Saved searches, research notes, and unfinished work | Preserve the question, attempts, rejected hypotheses, and next useful action across sessions. | Resume without repeating completed searches or losing user decisions. |
| R14 | New-record and new-hint updates | Revisit affected questions when collections or relevant tree facts change; notify about meaningful findings. | Incremental rescanning, deduplicated findings, controllable watch settings, and a clear reason for each update. |
| R15 | Family collaboration and portable research | Keep shared case notes and decisions understandable; generate sourced research packets and exports. | Permissions, attribution, concurrent review, export, and history remain correct. |
| R16 | Upload personal documents and bring an existing tree | Turn uploaded material and imported facts into a research starting point, identifying what is already sourced. | Existing import/upload paths enter the same evidence and review pipeline without duplicating people. |

Keep R01–R16 as a release checklist with status: not started, building, pilot, verified. No item is marked verified without its completion evidence. An external archive link may satisfy an access handoff, but does not count as an integrated searchable collection. Track collection access separately from implemented functionality.

The catalog must cover vital/church, household/census, migration, military, burial, newspaper, probate/notarial, and other supported record classes as collections become available. A common record representation permits growth without rebuilding the product for each type. Findmypast's documented hints span multiple record classes and other trees, reinforcing that the complete experience must extend beyond vital records. [Findmypast](https://www.findmypast.co.uk/blog/family-tree/tree-builder-faqs)

### AI is the organizing principle

The primary interaction is **“Help me discover and document my family.”** Users can start with a person, a question, a branch, a document, or an ordinary search. All entry points create or continue the same research state. The AI plans, invokes permitted search/document tools, compares evidence, requests a specific missing detail when needed, and prepares changes. The visual workspace shows and controls that work directly.

Manual actions are equally first-class: changing a filter, correcting a transcription, selecting another candidate, or rejecting a relationship updates the same state that the AI uses. There must not be a separate chat history that disagrees with the research workspace. Every contextual AI action opens or updates a concrete finding, comparison, search, or draft.

Use deterministic code for exact retrieval operations, data integrity, constraints, and writes. Those are tools within the AI-led workflow. Use model reasoning where interpretation and choosing the next action matter. This division gives the researcher both capable automation and inspectable results.

The architectural opportunity is to design this shared state and evidence model before expanding the feature. The existing tree, authentication, import/export, and history remain useful foundations; the Records experience and orchestration can be redesigned around AI without preserving the current fragmented workflow. Competitors also develop AI, so the advantage must come from execution and measured user benefit rather than an assumption that they cannot change.

Five flagship acceptance demonstrations:

1. **Build a supported branch:** from one ancestor, connect multiple documents into parents, siblings, spouses, and events; preview all proposed changes and approve selected families together.
2. **Separate namesakes:** show two plausible people, the evidence distinguishing them, and the record needed when neither can yet be selected.
3. **Break through a missing date:** find a person through a relative, household, witness, or location without assuming the tree already contains the answer.
4. **Correct an inherited mistake:** find contradictory evidence, show which conclusions depend on the old fact, and revise only explicitly approved conclusions.
5. **Read difficult evidence:** navigate a multi-page document, show uncertain names and relationships alongside the scan, and ask for a targeted human reading when necessary.

### What makes the plan state of the art

Use current methods as candidates to evaluate, not a promise that the largest model wins. A July 2026 controlled entity-matching study found that generative matchers did not universally outperform cross-encoders, with different strengths under distribution shift. This supports benchmarking architectures on our data rather than choosing by model size. [Study](https://arxiv.org/abs/2607.24688)

Historical record linkage research already demonstrates the relevance and difficulty of relationships, roles, and time. Its findings motivate joint family assessment, without establishing that our implementation will be accurate. [Historical linkage research](https://arxiv.org/abs/1612.04286)

Maintain a production baseline and a challenger evaluation track. Promote retrieval, handwriting, ranking, or reasoning changes only when the relevant held-out measures improve. New model releases trigger evaluation, not automatic production replacement.

## 2. What the code establishes

| Current behavior | Consequence and required change |
| --- | --- |
| Automatic hints use fixed name/year retrieval, source-type and place scoring. AI explanations are display-only. | Full-record evidence must precede a supported identity assessment. Source reliability is separate from identity. |
| AI research chooses queries and records; tree linking then uses fixed rules. | Share one evidence assessment across search, hints, and uploads. AI already exists; deeper integration means better decisions and continuity. |
| Open Archives search requests 30 rows at offset zero, filters locally, and retains at most 10. | Relevant results can be excluded before AI sees them. Fix retrieval and pagination before attributing failures to matching. |
| Tree matching rejects dates more than three years apart, uses substring place matching, and defaults unresolved cases to create. | Model uncertainty and historic places explicitly; add an unresolved decision. Absence of a match is not proof of a new person. |
| A pinned record subject receives score 100 in review-plan construction. | Search focus/pinning is navigation context, not identity evidence. Evaluate pinned subjects too. |
| Records review queues live in component state. Facts, relationships, events, and citations save through separate calls. | Persist review drafts and add a transactional approval path. Closing a tab must not lose research; citation failure must not leave newly applied facts uncited. |
| Background hints run through GitHub Actions four times daily. | Keep this for scheduled discovery initially; it cannot provide interactive job delivery. |

Relevant implementation areas: `apps/web/lib/records`, `apps/web/components/records`, and existing tree records API/actions. Preserve their extraction, citation, history, and privacy behavior where compatible with this plan.

## 3. Workspace and researcher behavior

Keep Records as the main navigation label. Offer a research home with prioritized findings, unresolved contradictions, saved investigations, and a prominent question/search input. Group results by question and record; a certificate mentioning several family members should read as one discovery.

Desktop investigation: family/question context, findings, and a source/evidence inspector. Contextual conversation opens alongside the selected question or document. On mobile, use explicit Findings, Evidence, and Conversation views with saved selections. Reuse existing app typography and components; avoid adding another unrelated design system.

Every finding answers: what was found, what it might establish, why it may fit, what conflicts, and what remains unverified. Show original document and holding archive when available. Distinguish original text, transcription, translation, and researcher inference. Corrections to a transcription create a new version rather than changing the source silently.

Field-level links open the supporting structured field or page passage. Image highlights require verified coordinates; a text fragment alone is not a bounding box. An unavailable scan leaves a usable index comparison and an external archive link.

Let users compare candidates, change search assumptions, save a lead without applying it, mark a wrong person, and resume later. When records cannot settle the question, provide the searched sources/ranges and a specific next step. Never turn exhausted search into a claim that a person or event did not exist.

Show factual progress from saved job events: sources searched, records inspected, evidence compared. Do not display invented progress percentages or hidden model reasoning. Onboarding starts with one suitable ancestor and one question rather than a tree-wide backlog.

Add a **proposed branch preview** linked to the existing tree viewer: existing people, proposed people, and disputed links are visually and textually distinct. Selecting a link opens its evidence. Each family group has a short summary and expandable details; users can accept supported items, defer disputed ones, or correct an assignment without restarting research. Do not require one modal per person or bury a disputed parent among hundreds of selected fields.

Approval is dependency-aware: selecting a relationship requires resolving both participants, and deselecting a proposed person deselects dependent relationships and events. A multi-family investigation can be approved in separate coherent groups. The transaction boundary is the explicitly selected group, with the full before/after diff available before submission.

Save a portable research packet with the question, consulted collections and searches, evidence references, competing conclusions, accepted conclusion, unresolved issues, and next steps. Provide HTML for reading/printing and structured JSON for preservation; preserve supported facts and citations through the existing GEDCOM export, with round-trip tests rather than assuming arbitrary research metadata fits GEDCOM. Family collaborators can leave case notes under existing permissions, without silently changing the assessment.

## 4. Retrieval, evidence, and identity

### Retrieve before reasoning

- Extend provider queries with relative names/roles, collection filters, and pagination; return hits, total count where available, continuation, and typed success/error/partial status.
- Implement documented Open Archives parameters, including `eventplace`, `birthplace`, `relationtype`, `sourcetype`, `archive_code`, and `start`. Its documentation also supports two names and year/period expressions in the name query. Validate each supported combination with public historical fixtures; the current code's observations about differently named parameters do not establish that documented filters fail. [Search API](https://www.openarchieven.nl/api/docs/records/search.php)
- Retain original role/person identifiers until after record grouping. Budget exhaustion returns a continuation and a partial-search label, never a false exhaustive result.
- Generate bounded spelling, patronymic, and date variants; use a distinctive deceased relative when helpful. Search the tree's asserted date plus a controlled alternative window so incorrect tree facts do not hide contradictory records.
- Fetch full records for shortlisted candidates. Log retrieval exclusions separately from identity rejections so missed records can be diagnosed.

### Preserve evidence independently of conclusions

Store source identity and retrieval time, original structured fields or permitted text, extraction version, record participant roles, and evidence locators. Assessments reference this evidence and a versioned tree-context snapshot. Keep tree context private to its tree even when the source is public.

Represent each claim as subject, fact/relationship, original value, normalized comparison value, evidence reference, and extraction uncertainty. Retain contradictory claims; the tree's selected value is a conclusion, not a replacement for the evidence.

Deduplicate exact provider identities automatically. Group cross-provider copies only when the archival reference establishes common origin. Otherwise flag possible duplicates without silently collapsing them. Copied trees and mirrored indexes do not become multiple independent confirmations. WikiTree profiles remain research leads unless their underlying evidence is retrieved and assessed.

### Assess identity with a hybrid pipeline

Use deterministic candidate generation, then structured AI comparison of hydrated records and eligible family context. Compare candidates together, with a none-of-these option. Keep original dates plus intervals for approximate dates, stated ages, and before/after dates; distinguish event and registration dates. Normalize places with explicit aliases and geography where known, retaining ambiguity when unknown.

AI returns evidence references for supporting and conflicting facts, alternative identities, unresolved questions, and a recommended next search. Validate referenced IDs, values, and quoted spans server-side. Those checks establish reference integrity, not whether a passage actually proves the conclusion. Evaluate semantic support separately; flag uncertain inferences and require review. The explanation is rendered from the assessment rather than generated independently of it.

Enforce structural checks in code: no self-parent or self-partner links, no contradictory assignment of distinct participants, no use of inaccessible people. A date or gender conflict triggers review rather than an automatic declaration that identity is impossible. Clear structural contradictions cannot be overruled by persuasive prose.

Keep separate extraction certainty, source quality, identity status, and research outcome. Identity statuses: supported, possible, conflicting, insufficient evidence. Outcomes: answered, partially answered, unresolved. No user-facing probability until independently calibrated. Add `unresolved` to person decisions; creating a person is an explicit reviewed choice.

Use existing model infrastructure initially, with a pinned model/prompt version for evaluation. Measure stronger-model escalation on difficult cases before enabling it. Do not add fine-tuning or a vector database in the initial release; neither fixes missing candidates by itself.

### Research policy: choose the next useful evidence

Persist competing hypotheses and the questions that distinguish them. For each next action record its source, discriminating fact, expected usefulness, cost class, and result. Example: if two namesakes share a birth year but have different parents, prefer a marriage certificate naming parents over another generic name search.

Start with explicit policy rules using collection coverage, missing discriminating facts, candidate ambiguity, and unused search variants. Prefer independent evidence, then escalate model capacity or search depth only for an unresolved question. Do not label the priority an information-gain probability until measured and calibrated. Compare this adaptive policy against a fixed search sequence under the same budget.

Run a contradiction check before marking a question answered: inspect competing candidates and material conflicts already retrieved. A second AI pass can locate overlooked issues, but agreement between two model calls is not independent historical evidence. Use source diversity and human adjudication to establish accuracy.

Negative searches record the exact collection, query, dates, filters, pagination completeness, failures, and coverage limitations. Absence becomes evidence only when the expected record and search coverage justify it. A failed or partial request never counts against a hypothesis. Stop when evidence resolves the question, when useful permitted actions are exhausted, or when the budget is reached; explain which condition occurred.

### Family reconstruction and hypothesis dependency

Maintain an evidence graph inside Postgres: distinct record mentions, candidate historical identities, family/event assertions, and support/conflict links. Do not merge a mention with a tree person simply because it is the current best candidate. Add hypotheses and dependency links to the assessment model; a graph database is not required initially.

Perform bounded joint assignment over retrieved family groups, retaining alternative assignments and an unresolved option. Pairwise similarities provide inputs; temporal and relationship checks evaluate the combined assignment. Keep the solver interface separate from model-generated features and benchmark it against greedy per-person matching. Bounded search must report truncation rather than imply the optimal family reconstruction was found.

Protect against circular corroboration: a proposed parent cannot become confirmed context merely because another proposal depends on that parent. Every supported family link must trace to source evidence, with its dependent assumptions identified. A correction invalidates dependent assessments and queues reassessment; it does not automatically retract user-approved facts.

Support remarriages, deceased siblings with reused names, adoption/step relationships where records establish them, aliases, and repeated mentions of one participant. Only distinct participant entities are subject to exclusive assignment; the same individual mentioned twice on a page must not be forced into two people. Do not apply naive ancestry-cycle restrictions to pedigree collapse, where an ancestor legitimately appears through multiple branches.

### Document intelligence as a measured subsystem

Keep first-pass transcription independent of the expected tree identity to reduce reading a desired name into the document. Detect page layout and record boundaries, retain page order, and handle multi-column registers and marginal corrections. Preserve original text and uncertain alternatives; translation must not silently normalize a name or convert baptism into birth.

Benchmark the current vision model against a specialist handwriting service on representative Dutch, Latin, and French-language Dutch records. Transkribus documents recognition APIs, specialist models, and structured exports; it is a candidate requiring capability, access, and cost validation. [API](https://www.transkribus.org/text-recognition-api)

Historical handwriting benchmarks show material variation across models and datasets; general vision ability is not enough to select a transcription engine. [Benchmark](https://arxiv.org/abs/2503.15195)

Use disagreement on identity-critical text to trigger a focused reread or manual inspection. Measure names, dates, roles, and relationship extraction separately from overall character accuracy. Two agreeing transcriptions of one image remain one source. The system may say a passage is illegible; it must not repair it into a plausible family fact.

### Research quality and accumulated knowledge

Use genealogy's distinction between information, evidence, and conclusions. A directly stated relationship, an inference across several records, and an absence-based argument need different explanations. Preserve unresolved inconsistencies rather than lowering their visibility after a high aggregate score. This follows the emphasis on source analysis, evidence independence, correlation, and conflicting evidence in BCG's standards overview. [Standards overview](https://www.bcgcertification.org/images/files/ConversionNewtoOld.pdf)

Store a concise, inspectable argument for a conclusion: evidence used, alternatives considered, unresolved limitations, and the user's decision. Never label the output professionally proved merely because a model generated an argument.

Learn from corrected transcriptions, rejection reasons, and adjudicated cases through versioned offline evaluation. Ordinary user acceptance is feedback, not a training label. Private family data stays out of shared training by default; opt-in reviewed examples and permitted public records form the improvement dataset. Separate training and evaluation families and record origins permanently.

## 5. Durable execution, interfaces, and approval

Add tree-scoped `research_investigations`, `research_jobs`, `research_steps`, `research_evidence`, `research_assessments`, and `research_review_drafts`. Add record mentions, family hypotheses, and assessment dependency links as relational child tables for joint reconstruction. Reuse `record_hints` as an inbox projection and existing sources/history for accepted conclusions. Jobs store budgets, checkpoints, cancellation, attempts, context revision, and terminal outcome. All new tree data requires RLS and existing visibility checks.

Expose authenticated investigation create/read, start/continue, cancel, draft update, and approve endpoints under the tree API. Creation/start uses an idempotency key and returns a persisted ID; progress polling is read-only. Draft updates use optimistic versions. Conversation tools may start permitted searches and prepare drafts but cannot invoke approval.

Use QStash for durable HTTP delivery of bounded worker steps, with Supabase as the source of truth. This is a new service dependency, not an assumed capability of the existing Upstash Redis account. Provisioning and a deployed recovery test are prerequisites to enabling deep research. QStash supports retried delivery; duplicate delivery still requires application idempotency. [Delivery documentation](https://upstash.com/docs/qstash/overall/getstarted)

Send job/step IDs through the queue, not family dossiers. Verify signatures; acquire database leases; checkpoint a step before dispatching the next. Use a transactional outbox and scheduled recovery dispatch for the crash window between saving a step and sending its successor. External calls can repeat after uncertain failures; reserve budget before attempting them. Never claim exactly-once external execution.

Each worker step must fit the hosting function's verified execution limit. A durable queue does not extend that limit. Poll active jobs every two seconds with backoff, pause polling in hidden tabs, and resume from saved state. Cancellation prevents subsequent calls; an already dispatched provider request may finish, but cannot write tree facts.

Initial pilot limits: standard 6 search requests, 10 hydrations, 8 model calls; deep 30, 50, 24 respectively. Each page counts as a request. Bound model input/output and reserve estimated maximum cost, including retries, before each call. Pilot spend ceilings: USD 0.50 standard, USD 3 deep, USD 10/tree/day, and USD 50/day service-wide, configurable by the operator. These are cost-control defaults, not estimated prices or a promise that every investigation fits. Stop with useful partial results when the first limit is reached; fail closed if metering is unavailable. Explicit continuation allocates a new bounded run.

Before general release, replay the benchmark to set production tiers from measured cost per correctly resolved question. Treat all pilot limits as tunable operating controls, not product-quality targets; a deep investigation must be allowed a clearly disclosed larger budget when that is necessary and deliberately chosen. Account for transcription, storage, and queue costs as well as language-model tokens. Record censored investigations that ran out of budget so low spending cannot hide poor completion rates.

Limit Open Archives to 3 requests/second across this application's workers and interactive callers, with shared limiting and backoff; its documented ceiling is 4 requests/second per IP. Separate background and interactive budgets so a whole-tree scan cannot starve a user. [Provider limits](https://www.openarchieven.nl/api/docs/)

Approval uses a new authenticated database transaction that validates selections, current values, permissions, participant relationships, and evidence references; writes selected people/facts/relations/events, citations, hint decisions, and history together; and records the idempotent result. A stale relevant fact returns a conflict and refreshed draft rather than overwriting. Preserve unaccepted findings. Undo uses existing history semantics and must not erase unrelated later edits.

Force reviewed application on every records entry point, including old links and scans; do not change unrelated AI feature settings. Invalidate/reassess findings when relevant tree context or extraction changes. Never revive dismissed hints solely because a model version changed; surface materially new evidence as an explicit new finding linked to the earlier decision.

Preserve deceased-only external tree context and hidden-person exclusions. Public documents can mention living or unknown-status people; exclude those extracted participants from follow-up searches and automatic background expansion. User uploads retain the existing explicit processing flow. Recheck access when reading results and executing later job steps, including after membership or visibility changes.

## 6. Archive growth alongside product development

Build a collection/access matrix from verified sources: geography, period, record types, index versus image access, supported search, source overlap, permitted storage/AI processing, attribution, cost, and approval status. Display known coverage and unavailable sources to users. Unknown coverage must remain unknown.

First deepen Open Archives records. Next add its documented full-text transcription search as a separately evaluated capability; documentation establishes the interface, not that every relevant register is transcribed. [Transcription API](https://www.openarchieven.nl/api/docs/transcriptions/search.php)

Prioritize additional collections by measured unresolved questions and unique evidence they can supply. Investigate CBG/WieWasWie and holding archives for vital/household coverage, KB/Delpher for newspapers and notices, and Oorlogsbronnen for relevant wartime questions. These are integration candidates, not promises of unrestricted commercial access. KB documents data services; Oorlogsbronnen documents linked datasets and source-specific reuse considerations. [KB](https://www.kb.nl/onderzoeken-vinden/voor-onderzoekers/dataservices-apis-en-downloads), [Oorlogsbronnen](https://www.oorlogsbronnen.nl/linked-open-data)

Maintain a local searchable index only for explicitly permitted datasets or user-owned materials when benchmarked retrieval requires it. Use lexical/name/date search first and evaluate semantic retrieval for full text as a separate challenger. Add incremental ingestion, provenance, deletion/takedown handling, and licensing metadata before scaling. This is the long-term data-quality investment; simply adding more provider logos cannot establish broader useful coverage.

For collections requiring a visit or manual request, show a source-backed catalog lead and draft request with repository/reference details. Do not fabricate holdings, order documents, or contact archives automatically. Digitization and access gaps remain visible in the research outcome.

Commercial track deliverables: prioritized Dutch collection gaps, candidate partners, an access questionnaire, and draft outreach. Evaluate FamilySearch separately from commercial subscriptions. Do not assume a user's subscription permits third-party API/image access; FamilySearch distinguishes application compatibility from access to designated collections. [Access requirements](https://developers.familysearch.org/main/docs/compatibility-checklist)

No paid agreement, purchase, or outreach is authorized by this plan. Implementation can prepare materials and adapters; external commitments require explicit authorization. Core releases must remain useful without partnership approval. Add restricted adapters only after capabilities and rights are confirmed.

## 7. Release sequence and measurable gates

### A. Retrieval and evidence foundation

Implement provider contract tests, pagination/filter corrections, error/partial status, evidence references, unresolved identity, and verified full-record assessment. Run the new assessment in shadow mode. Build the benchmark concurrently; do not delay retrieval fixes until a complete new UI exists.

Exit: known records beyond the first page are retrievable; role/date/relative searches work on public fixtures; invalid evidence references cannot enter assessments; semantic citation support is measured independently; old accepted/dismissed history remains intact.

Parity coverage: build the common foundation for R01–R03, R08, R10, and R16. Early availability is not yet complete parity.

### B. One complete research journey

Ship persistent workspace, contextual conversation, durable jobs, record comparison, transactional review, and the three core question types. Keep existing routes as compatible entry points to this shared workspace. Start a limited branch pilot with the new supported tier gated by evaluation.

Exit: a user can start research, close the tab, return, inspect competing identities, approve selected sourced changes once, and safely undo through history. An outage or worker restart cannot lose the investigation or apply partial tree changes.

Parity coverage: usable R01, R02, R07, R08, R13, and R16, with initial R09 and R10. Implement manual search and AI-directed research together.

### C. Proactive verification and broader coverage

Add branch research, prioritized background verification, transcription search, and approved partner adapters. Background work first targets unanswered questions and meaningful discrepancies rather than generating a larger undifferentiated inbox. Keep previous decisions and user exclusions.

Exit: background and interactive paths use the same assessments; provider/cost limits hold under load; useful findings improve without increasing observed wrong-person matches. Roll out by tree behind separate retrieval, assessment, workspace, and background flags. Rollback stops new jobs and retains evidence and approved history.

Parity coverage: complete R03–R06 and R11–R15 for the supported sources, plus collection expansion under R01. User-controlled watching belongs to this stage; it is not a request to create an automation in the development task.

### D. Flagship family reconstruction and comparative validation

Ship joint family hypotheses, dependency-aware branch previews, adaptive discriminating searches, difficult-document escalation, and portable research packets. Promote each advanced method only after its component evaluation passes; a failed experiment retains the simpler production method rather than blocking unrelated progress.

Run the five flagship demonstrations on hidden cases and conduct the comparative study below. Add new countries only with region-specific name/date/record-role handling, verified collection access, native-language review, and a held-out regional benchmark. The schema is international from the beginning; quality labels are enabled only for tested regions and record types.

Exit: superior measured performance on the declared research tasks at the flagship quality threshold. Stages A–C are useful releases, but do not constitute completion of the world-leading ambition.

Parity coverage: verify all R01–R16, including complete R09 and R10, then assess the AI-led improvements head-to-head. Any unmet capability remains an explicit release gap rather than being hidden by an aggregate benchmark score.

### Ownership and critical dependencies

Implementation needs accountable owners for product/research UX, genealogy evidence and adjudication, retrieval/ML evaluation, backend/jobs/transactions, and collection access. One person can hold several roles, but ground-truth adjudication requires two reviewers with Dutch genealogical competence. This plan does not assume that a code-only agent can replace that expertise.

Critical path: representative labelled evidence → trustworthy retrieval and assessment → durable evidence storage and atomic review → complete research journey → joint branch research and comparative validation. UI prototyping and access diligence can proceed alongside the foundation. Agree a tested workspace prototype with target users before completing the larger UI build.

New dependencies are explicit: managed job delivery, access to evaluation records/images, expert review time, and any chosen recognition service. Existing credentials do not establish those entitlements. Establish cost and hosting feasibility at Stage A; do not invent a completion date before these are resolved. No commercial negotiation or access dependency may silently become a prerequisite to the open-source first journey.

### Evaluation protocol

- Build at least 500 manually adjudicated candidate pairs plus 100 end-to-end questions with known relevant records. Include common names, wrong dates, missing birth years, Dutch spelling/patronymic variants, multi-role records, uncertain ages, absent scans, and deliberately unresolved cases.
- Two reviewers independently label held-out cases and resolve disagreements. Split by family and original record; copied records cannot cross train/development and test splits. User acceptance and AI grading are not ground truth.
- Compare current pipeline, improved retrieval with deterministic matching, and the same retrieval with hybrid AI assessment. Report retrieval recall separately from matching precision/recall and abstention. This distinguishes better search from better AI.
- For the limited branch pilot, require a one-sided 95% confidence lower bound of at least 98% precision on held-out supported predictions. For orientation, this requires at least 149 independent supported predictions with zero errors; a 500-pair benchmark may not supply enough. Expand the set if necessary. Report family clustering and subgroup results; do not promote an inadequately tested subgroup.
- Require no end-to-end retrieval-recall regression and at least 20% relative reduction in median time to a correct sourced decision in a counterbalanced pilot of at least five target users doing matched tasks. Treat small-pilot results as directional, not population-level proof.
- Test relation assignment, evidence fidelity, malformed model output, source-copy inflation, prompt injection, RLS, visibility changes, unavailable providers, duplicate job delivery, dispatch failure, budget exhaustion, stale/concurrent approval, citation failure, and rollback.
- Verify NL/EN copy, keyboard/focus behavior, narrow-screen evidence review, and honest empty/partial/error states. Persisted results should render within two seconds at p95 in the pilot; measure external research latency separately and make no fixed archive-response promise.
- Track supported precision, wrong-person decisions, resolved questions, review time, useful findings per investigation, abandoned reviews, uninspected backlog, provider failures, queue delay, and cost per resolved question. Review the first 100 supported pilot decisions manually before widening.

### Flagship evaluation beyond the pilot

Build a second, hidden evaluation set targeting at least 2,000 identity/relationship decisions, 300 complete research questions, and 200 annotated document pages across multiple archives, eras, and handwriting styles. Expand these counts when the confidence requirements need more independent examples. Do not reuse the pilot as a final test after tuning against it.

Raise the supported identity/relationship tier to a one-sided 95% lower confidence bound of 99.5% precision before flagship rollout. With independent trials and no errors, 598 supported predictions are needed; family-dependent observations require clustered analysis or additional independent families. This is a release criterion to demonstrate, not an accuracy claim. Report recall and the fraction of cases labelled supported at the same time so blanket abstention cannot pass as success.

Evaluate a proposed branch as a whole as well as each edge. One wrong ancestor can undermine a branch even if most names/dates are correct. Report fully correct branch rate, incorrect new-person rate, unsupported relationship rate, unresolved contradictions, and human corrections required per approved branch. Never multiply edge scores into an uncalibrated branch probability.

Create adversarial cases that intentionally challenge the starting tree: corrupted dates, shuffled candidate order, repeated sibling names, incorrect spouse, mirrored sources, plausible but irrelevant quotations, and a missing correct candidate. Blind first-pass transcription to expected identities. Test after redacting the expected answer from context. Track performance on unseen archives and future collection snapshots to expose memorization and distribution shift.

For document intelligence, measure critical-field exactness and role/relationship correctness, with original spelling preserved, alongside character/word error rates and layout quality. For explanations, have expert reviewers judge whether each material conclusion follows from the cited passages; valid URLs alone do not pass. Require no unresolved severe grounding or wrong-person defect in the release suite; publish observed rates and uncertainty, not a zero-error guarantee.

Run two distinct competitor comparisons using permitted access and the same declared task set:

- **Shared-evidence comparison:** identical records and starting facts measure reasoning, transcription, review effort, and correct conclusions independently of archive exclusivity.
- **Real-product comparison:** each product uses its normally available collections and documented subscription tier. Include access costs, discovery failures, and unavailable evidence rather than excluding inconvenient cases.

Use at least 30 representative participants split across beginners and experienced researchers, with counterbalanced matched tasks and independent blinded grading of conclusions. Conduct a power analysis using the pilot's variance and increase sample size if needed. Record product versions, collection coverage, budgets, and evaluation date. Run Ancestry, MyHeritage, and FamilySearch comparisons separately; report all results and unsupported task categories.

Pre-register the flagship target: at least 30% less active user time per correctly completed research question than the strongest tested comparator, with no material degradation in adjudicated error rate or correct completion rate. Report uncertainty using participant/task-aware analysis, a prespecified error noninferiority margin of 0.5 percentage points, and a correct-completion noninferiority margin of 2 percentage points; the absolute 99.5% supported-tier gate still applies. A nonsignificant difference is not evidence of equivalence. If the study is underpowered or inconclusive, collect more evidence or narrow the claim.

Continue monthly failure review and challenger evaluation. Publish only claims supported by the tested populations: for example, the fastest measured workflow on the declared Dutch research tasks. A worldwide superiority claim remains unearned until comparable evidence spans the countries and record types it names.

## Final acceptance principle

The feature is ready when a researcher can discover something correct, understand and challenge the evidence, and safely preserve the conclusion. AI should earn trust through that workflow. A polished interface, more sources, or confident prose cannot substitute for it.
