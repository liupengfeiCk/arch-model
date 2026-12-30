# Architecture-Driven Development (ADD): Reducing Entropy in the Era of AI Coding

> This document covers the original DSH plugin. See the [standalone guide](cli.md) for the current workbench.

**English** | [简体中文](legacy-dsh.md)

As AI coding tools enter everyday software development, the bottleneck in software engineering is shifting. Once code generation speeds up by orders of magnitude, teams run straight into a structural impasse: **humans can review neither the volume of code AI writes nor the sprawl of documentation AI maintains.**

Grounded in Fred Brooks's complexity taxonomy from *The Mythical Man-Month* and an information-theoretic view of **entropy reduction**, this guide explains why both full manual code review and Spec/Document-Driven Development (SDD) break down in long-lived repositories, and introduces an alternative: **Architecture-Driven Development (ADD)**. It then examines the twin alignment problems of AI engineering—aligning humans with AI, and aligning multiple AIs with one another—and why a **Shared View** is the most effective alignment medium. Finally, it walks through our open-source workbench **[`arch-model`](https://github.com/liupengfeiCk/arch-model)**—a **multi-agent architecture collaboration and evolution board built for human-AI co-engineering**—to show how ADD runs end to end on real codebases.

---

## 1. How AI Coding Broke the "Production–Audit" Balance

In the era of manual coding, writing code was slow and expensive. One engineer produced two to three hundred effective lines of code a day, and a teammate spent twenty or thirty minutes on code review. **Code production rate and human review bandwidth operated at the same order of magnitude**, so line-by-line human review could reliably serve as the quality backstop.

AI coding shatters that equilibrium: code generation speeds up by 1 to 2 orders of magnitude, while human working memory and reading bandwidth remain fixed biological constants.

Fred Brooks's classic distinction in *The Mythical Man-Month* and *No Silver Bullet* pinpoints the root cause:

- **Essential Complexity**: domain concepts, module responsibility boundaries, state transition rules, concurrency and consistency protocols, and cross-boundary data contracts—the inherent difficulty of the problem itself.
- **Accidental Complexity**: language syntax, boilerplate, glue forwarding, duplicated validation, local defensive checks, and fragmented wrappers.

AI does not eliminate essential complexity, yet it drives the marginal cost of producing **accidental complexity** close to zero. Optimizing to "get it working quickly and stay locally safe" within a single turn, generative models naturally pile on redundant guards, copy-paste parallel flows, and wrap thin temporary abstractions. Over successive iterations, the repository accumulates **meaningless information entropy**—the code runs and unit tests pass, while global readability and maintainability steadily collapse.

![Imbalance between AI code generation rate and human audit bandwidth](../images/fig-01-entropy-imbalance.png)

---

## 2. Why Full Manual Review of AI Code Cannot Scale

The instinctive response to AI-driven entropy is stricter code review: require humans to inspect every line AI modifies.

In information-theoretic terms, this fails by design. **The human brain excels at low-entropy, high-compression signals with clear topological structure, and quickly overloads under continuous high-entropy noise.**

When an AI modifies a thousand lines in a single change, the vast majority of the diff consists of accidental details—naming, local control flow, repeated error handling, and boilerplate wiring. The essential structural shifts that determine the system's long-term health (layer-crossing dependencies, missing failure terminal states, silently duplicated workflows) make up a tiny fraction, completely diluted in high-entropy noise.

Insisting on full manual code review traps teams in a lose-lose dilemma:

1. **Rubber-stamp reviews**: attention decays rapidly across dense diffs, degrading review into "skim the main file, see green tests, click Approve," while the real architecture erodes unnoticed.
2. **Humans become the throughput ceiling**: genuine line-by-line review caps the entire delivery pipeline at human reading speed, erasing AI's productivity advantage. What Brooks described as "communication overhead consuming man-months" becomes **"review overhead consuming token throughput."**

At AI code-generation speeds, line-by-line human inspection of raw source code is physically outmatched as the primary safeguard of system quality.

---

## 3. Why Letting AI Manage Docs (SDD) Is the Wrong Compression

Once reading all the code becomes untenable, **SDD (Spec / Document-Driven Development)** emerges as an intuitive workaround: let AI generate and maintain `spec.md`, `plan.md`, and `tasks.md`; humans review the prose; AI writes code from the docs.

SDD rightly recognizes the need for an abstraction layer above code, yet chooses the wrong carrier. **Natural language is itself a high-entropy medium.** AI generates entropy in code; in prose documents, it generates entropy more subtly and with even fewer guardrails. Source code at least faces compilers, type checkers, and unit tests; natural-language specs lack even basic static verification.

In any continuously evolving repository, SDD predictably runs into six structural failures:

1. **Incremental slice pile-up with no live whole-system view**
   SDD appends `spec-001`, `spec-002`, `spec-003` per feature. Ten iterations later, the repo holds a stack of chronological patches, and no single document answers "what does the system actually look like right now?" Worse, retrieving stale specs into the context window actively pollutes future reasoning.
2. **Plausible prose hiding hard logical bugs**
   LLMs excel at producing fluent, neatly formatted, multi-thousand-word documents. Missing boundary cases, orphaned states, circular dependencies, and conflicting rules blend seamlessly into smooth prose—leaving reviewers with the illusion that everything sounds reasonable.
3. **Zero pressure to abstract, tacitly encouraging parallel copies**
   Prose narrates features linearly and tolerates repetition effortlessly. Feature A describes "validate → read → mutate → refresh"; Feature B describes nearly the same sequence. Each spec looks complete on its own, inviting AI to generate duplicated parallel implementations across the codebase.
4. **Granularity drift into a second copy of the code**
   Coarse specs fail to constrain AI's implementation choices; tightening them drags function names, field types, and `if` branches into Markdown until the spec becomes a second codebase written in prose. Every code change now demands dual maintenance, guaranteeing rapid divergence.
5. **One-way waterfall and inevitable rot**
   When coding exposes a flaw in the spec, the path of least resistance is patching the code directly and skipping the doc update. As Brooks warned decades ago, documentation separated from implementation inevitably rots into untrusted historical artifacts.
6. **Low context signal-to-noise ratio for AI**
   Long Markdown files spend context tokens on background framing, polite transitions, and boilerplate templates, burying the core invariants that actually govern correctness.

Handing prose documentation to AI achieves no real entropy reduction: it replaces auditing high-entropy source code with auditing an uncompiled mountain of high-entropy prose.

---

## 4. Architecture-Driven Development (ADD): Rebalancing Human-AI Labor with Low-Entropy Models

### 4.1 Theoretical Foundation: Conceptual Integrity and Strategic Entropy Reduction

Brooks distilled software engineering's foremost design principle in *The Mythical Man-Month*:

> **Conceptual integrity is the most important consideration in system design.**

To preserve conceptual integrity, Brooks proposed the Surgical Team model, concentrating core architectural authority in a compact, unified locus. Translating that insight to the AI coding era yields the core shift of **Architecture-Driven Development (ADD)**:

1. **Accept localized entropy**: stop trying to hand-polish every line of accidental local noise in AI-generated code.
2. **Move the human audit surface**: step out of raw high-entropy source code and prose specs, and **audit the codebase's low-entropy structural representation—the living Architecture Model**.
3. **Contain the blast radius**: **as long as the architecture holds, local code remains controllable.** Once domain boundaries, dependency directions, core domain concepts, state-machine completeness, concurrency protocols, and cross-boundary contracts are locked down at the architectural level, how a module structures an internal loop or names a temporary variable stays safely inside local guardrails—verified by compilers and unit tests, and cheaply rewritable by AI at any time without risking global collapse.

This is engineering **entropy reduction**: focusing finite human cognitive bandwidth exclusively on high-density essential complexity.

![Comparison of three engineering audit paradigms: Line-by-Line Code Review vs. SDD vs. ADD](../images/fig-02-paradigm-comparison.png)

### 4.2 Steady-State Modeling & Code-Model Alignment: Four Design Principles

Drawing arbitrary box-and-arrow diagrams does not automatically reduce entropy—translating source code line-by-line into flowcharts produces high-entropy clutter too. ADD enforces low entropy through four steady-state modeling principles:

#### Principle 1: Single Living Source of Truth + Native Git (Eliminating Temporal Doc Entropy)
Keep exactly one live set of diagrams representing the current system (or active target state) in the repository—no manual indexes, version numbers, or archive folders. As requirements evolve, update the diagrams in place and rely entirely on Git for history and diff review.

#### Principle 2: Orthogonal Two-Layer Separation + Language-Independence Test (Stripping Accidental Complexity)
Physically separate **business intent** from **implementation constraints** so macro views stay crisp and trivial code never pollutes the model:

- **Architecture Layer (Business Intent)**: captures module boundaries, dependency directions, unified domain concepts, and primary business flows. Retries, idempotency keys, and fine-grained validation branches do not belong here.
- **Implementation Layer (Mechanism Constraints)**: created strictly on demand. Ordinary CRUD and thin pass-through logic get no diagram at all. Only non-trivial mechanisms—complex state transitions, atomic/concurrency protocols, multi-guard flows, or cross-boundary data contracts—sink into dedicated constraint diagrams grouped by cohesive mechanism.

Both layers must pass the **Language-Independence Test**: diagrams forbid function signatures, struct/JSON literals, `if` variable expressions, and private helper names. The litmus test is simple: hide the source code completely—could an engineer working in a different programming language implement an equivalent, correct system from the diagrams alone? Any diagram leaning on code snippets has failed to extract essential semantics and gets sent back.

#### Principle 3: Proactive Commonality Extraction (Rule of Two) — Pumping Negative Entropy into the System
In any closed system, entropy grows unless work is continuously done to remove it. In codebases, the single most common source of entropy growth is copy-pasted isomorphic logic scattered across entry points.

Duplicate structures spread across four or five source files are hard to spot in text. Projected onto 2D architecture diagrams, repeated skeletons jump out immediately. ADD enforces:
- Whenever an **interaction structure (flow skeleton)**—stripped of domain-specific nouns—appears **2 or more times** within a diagram or across diagrams, copy-pasting is forbidden.
- Independent review runs **flow-skeleton unification**, rejecting isomorphic duplication to extract a single shared protocol diagram and pinpoint parallel implementations in code.
- **Refactor the target architecture diagram first, then converge the source code to match.** Architecture diagrams stop acting as passive post-hoc documentation and become an **active refactoring engine** draining entropy out of the repository.

![Orthogonal two-layer architecture and Rule of Two proactive negentropy extraction](../images/fig-03-two-layer-and-negentropy.png)

#### Principle 4: Three Lines of Defense & Two-Stage Gate (Keeping Code Faithful Without Line-by-Line Review)
Skipping line-by-line human review does not mean letting code drift away from the architecture. ADD distributes verification across three layers, each doing what it does best:

1. **Architecture Defense (Human + Architect)**: audits low-entropy architectural changes, guarding conceptual integrity and boundary trade-offs.
2. **Code-Model Alignment Defense (Independent Verifier + Implementer)**: enforces a closed loop—*review target diagram → update code to match → audit code-model parity*—through a **two-stage gate**.
3. **Implementation Defense (Compiler + Automated Tests)**: guarantees deterministic local correctness inside the architectural guardrails.

The two-stage gate closes the handoff gap where refactors usually break down:
- **Stage 1 (Design Gate)**: update target diagrams only, leaving source code untouched. An independent verifier reviews design soundness and boundary clarity, explicitly marking the scope where the target model leads the code before signing off.
- **Stage 2 (Implementation Audit)**: the implementer modifies code within the approved scope and passes tests. The independent verifier then conducts a bidirectional check against the actual source—confirming that every module, boundary, and protocol promised in the model landed cleanly, and catching undeclared hidden persistence or pointless pass-through shells—before closing the delivery.

![ADD three lines of defense and two-stage gate handoff loop](../images/fig-04-two-stage-gate-loop.png)

### 4.3 Why Incremental Maintenance Isn't Enough: Zero-Based Architecture Evolution

Steady-state modeling and code-model gates keep day-to-day iterations inside clean guardrails. Yet over long lifespans, incremental modeling and local deduplication still hit a deeper ceiling: **the system gets trapped in a local optimum of its legacy model.**

Dual-write state sync, layered compensating rollbacks, parallel compatibility branches, and sprawling orphan-cleanup jobs usually stem from **the original architectural model itself**. Patching on top of a flawed model raises overall complexity even when every individual patch looks neat.

To break out of local optima, ADD pairs steady-state modeling with **Zero-Based Architecture Evolution**, built on four classic engineering principles:

1. **Audit Four Complexity Accounts: Keep, Decide, or Eliminate**
   Extending Brooks's taxonomy, an architecture audit classifies every source of complexity by cause:
   - **Irreducible Core Essential (`E_core`)**: inherent business rules, concurrency safety, and physical constraints. Keep these—and isolate them inside deep modules with narrow boundaries so they never leak across the system.
   - **High-Cost Edge Rules (`E_edge`)**: niche behaviors or legacy compatibility constraints that impose heavy branching and state taxes on the core topology. AI never silently drops requirements; instead, it prices each edge rule's architectural cost explicitly and puts it in front of a human to decide (**Keep**, **Cut**, or **Discuss**).
   - **Model-Induced Architectural Accidental Complexity (`A_arch`)**: complexity manufactured by the legacy model itself—split sources of truth, misdrawn module boundaries, duplicated protocols, or thin pass-through shells. Do not patch around it; **replacing the model evaporates it cleanly to zero**.
   - **Local Code Noise**: internal boilerplate and local details handled by compilers, unit tests, and steady-state guardrails.

2. **Break Historical Anchoring with Clean-Sheet Deduction**
   Staring at existing diagrams anchors human and AI thinking to legacy modules, making self-inflicted complexity look "inherent to the domain." Zero-based evolution puts the current diagrams aside first, derives an ideal model strictly from irreducible goals, hard invariants, and real axes of change, and only then compares that ideal against the current model—drilling into source code along every diff to verify real call chains and persistence constraints. True essence and legacy scars separate immediately.

3. **Slice by Axes of Change & Build Deep Modules (David Parnas & John Ousterhout)**
   David Parnas observed in 1972 that **module boundaries should encapsulate design decisions likely to change together (information hiding)**, rather than slicing mechanically by execution steps or technical layers. John Ousterhout's *A Philosophy of Software Design* sharpens the yardstick with **deep vs. shallow modules**:
   - A deep module hides substantial internal machinery (path validation, parsing, storage I/O, state coordination) behind a narrow, stable contract.
   - A shallow refactor explodes logic into thin forwarding wrappers—multiplying concepts and call hops while merely relocating complexity and adding a net **abstraction tax**.
   The clearest test of whether a refactor actually reduced entropy: **after the change, do external callers need to understand noticeably fewer concepts and cross-module edges?**

4. **Sandbox Comparison + Incremental Convergence (Avoiding the Big-Bang Rewrite Trap)**
   Stopping delivery for a ground-up rewrite is one of software engineering's deadliest traps. Zero-based evolution seeks a **clean-sheet perspective** without a big-bang freeze by decoupling thinking from execution:
   - Exploration runs entirely inside an isolated sandbox, leaving production code and formal diagrams untouched.
   - Once humans approve the target direction and edge-rule verdicts, the workspace retains both **Current (`M`)** and **Target (`M*`)** as dual rulers, converging code and formal diagrams in vertical slices with green tests at every step until the delta hits zero.

Together, ADD forms a dual-loop methodology: **Steady-State Modeling** maintains low-entropy daily guardrails and two-stage audits, while **Zero-Based Evolution** breaks out of local optima through explicit complexity accounting and target shaping.

---

## 5. Why Alignment Matters: Human-to-AI, AI-to-AI, and the Shared View

Once AI handles most of the coding, teams hit a wall deadlier than slow typing: **alignment failure**.

Early solo AI coding made it seem like longer prompts were enough. In real, long-lived engineering projects, however, two high-frequency, fragile alignment loops run simultaneously: **Human ↔ AI** and **AI ↔ AI**.

### 5.1 Human ↔ AI Alignment: Ending "Thousand-Line Surprises"

An architect's intent is highly compressed and packed with implicit constraints—which modules must never couple across layers, which seam exists for future extension, and which niche edge case isn't worth distorting the entire state machine.

LLMs operate by probabilistic completion: leave even a thin gap of ambiguity in natural language, and the model fills it with the most statistically plausible guess and writes all the code to match.

Relying purely on linear chat threads makes Human ↔ AI alignment slow and leaky:
- **Delayed feedback**: the conversation sounds completely aligned in prose, until AI edits a dozen files and writes a thousand lines—only for you to discover it inverted the core source of truth.
- **Verbal consensus decays**: by turn 20, or after a single context compaction, boundary decisions agreed on in turn 3 fade away and the agent quietly reintroduces rejected patterns.
- **Hidden cost of requirements**: in plain text, it is hard to see how one small extra rule twists the system topology into a web of edge cases, leading teams to rubber-stamp expensive architectural debt.

Human ↔ AI alignment must move **ahead of the first line of code**, onto an explicit medium that surfaces every hidden assumption for instant visual verification.

### 5.2 AI ↔ AI Alignment: Curing "Telephone-Game Drift" in Multi-Agent Teams

Modern AI engineering rarely stays inside a single chat box. Even solo developers routinely run **multi-agent workflows** (an architect agent designing, an independent verifier auditing diagrams and code, an implementer writing code and tests) and **cross-session relays** (continuing tomorrow in a fresh session, or handing off across context compactions).

A hard reality often gets overlooked: **separate AI roles and separate sessions share zero mental state.**

Handing work between agents via pasted transcripts or natural-language summaries triggers classic **telephone-game drift**:
- **Hard boundaries erode at every hop**: terminal states, concurrency invariants, and isolation rules painstakingly defined by the architect soften and drop out when paraphrased into prose tasks, making it easy for the implementer to cut corners.
- **Parallel agents diverge**: multiple implementers working concurrently without visibility into the shared structure invent incompatible abstractions and duplicate the same logic across modules.
- **Review and implementation talk past each other**: without a shared objective contract, code review degenerates into generic style nitpicks—missing real code-model drift and failing to anchor fixes to exact modules or interaction steps.

### 5.3 Why a Shared View Is the Optimal Alignment Medium

Look outside software engineering: every high-complexity, zero-tolerance, multi-role field arrived at the same battle-tested answer long ago.

- On construction sites, owners, architects, structural engineers, inspectors, and crews all gather around **the same set of blueprints**, marking revisions directly on the drawings.
- In air-traffic control towers and operating rooms, specialists coordinate under pressure because everyone reads **the same live situational display**.

**High-bandwidth multi-party alignment anchors every participant's attention onto a single spatial Shared View.**

In ADD, the living architecture model serves as that **human-AI shared view**, unifying both alignment loops at once:

1. **For Human ↔ AI: surface hidden assumptions before coding**
   Diagrams force AI to project module boundaries, dependency directions, state transitions, and contracts onto 2D topology before touching code. Layer violations, missing error exits, and disproportionate edge-rule costs become visible at a glance—eliminating rework before a single line is written.
2. **For AI ↔ AI: single low-entropy truth + spatial handoff with zero loss**
   Architects, independent verifiers, implementers, and every future session read and write the exact same compact, unambiguous structured model. Review threads, boundary disputes, human decisions, and implementation scopes attach directly to the relevant nodes or sequence steps instead of disappearing into 30,000-word chat logs. Switch agents, restart sessions, or compact context as often as needed—the next agent opens the shared view and picks up with exact precision.
3. **A live interactive surface, not static consensus**
   Humans click two modules on the canvas and speak through trade-offs; AI updates the diagrams and the canvas hot-reloads in real time; multiple agents then execute review, implementation, and final sign-off around that exact same board.

---

## 6. Open-Source Implementation: `arch-model`

To bring ADD and the Shared View into daily engineering workflows, we built and open-sourced **[`arch-model`](https://github.com/liupengfeiCk/arch-model)** on DeepSeek Harness (GitHub: `https://github.com/liupengfeiCk/arch-model`).

`arch-model` uses plain `.arch/*.mmd` (Mermaid) files inside your repository as its single source of truth. To humans, it renders as a drillable, annotatable, diffable 2D canvas; to agents, it is a high-signal structured DSL; to Git, every evolution is a clean line-level diff. Installing the plugin automatically mounts two skills: **`arch-modeling`** (steady-state modeling and the two-stage gate) and **`arch-evolve`** (zero-based architecture evolution).

The workbench runs in a three-pane layout:

- **Left Pane (Tree & Diff Navigator)**: orthogonal two-layer `.arch` tree aggregating Git status, evolution proposal diffs, and open annotation counts.
- **Center Pane (Collaboration Canvas & Evolution Lens)**: live Mermaid board for multi-agent inline review threads and in-place switching between Current (`M`) and candidate Target (`M*`) proposals.
- **Right Pane (Companion Main Agent Chat & Voice)**: select nodes right on the canvas, discuss by text or voice, and watch the canvas live-reload via SSE as the agent edits `.arch/`.

Let's walk through the full workflow using a real evolution case. **Context**: in DeepSeek Harness, users assemble multi-agent teams with distinct roles (architect, verifier, implementer, etc.). To let agents retain team conventions and role-specific experience across projects, the system includes a **cross-project memory domain (`memory/`)**—automatically injecting memory into each turn, distilling lessons after context compaction, and exposing Settings and Role Detail views for manual editing.

Over several iterations, team memory and role memory split into two nearly identical parallel stacks: duplicate stores, service protocols, tools, and frontend draft state machines. Screenshots 6.1–6.5 below come directly from the live workbench converging them into a **Single-Scope Memory Kernel (`memory-scope-kernel`)**.

---

### 6.1 Orthogonal Navigation & Current-State X-Ray

Click **Arch** in the top-right corner of any session to open the workbench. Figure 6-1 shows `.arch/memory/context.mmd` (the cross-project memory domain context diagram):

![Figure 6-1: arch-model workbench overview — orthogonal two-layer tree, drillable blue-outlined nodes, and current-state X-ray multi-node annotations](../images/arch-01-xray-overview.png)

- **Orthogonal two-layer tree & 7 diagram types**: each domain root keeps `CTX` (context boundary), `DOM` (domain model), and `FLOW` (business flow); mechanism constraints sink on demand into a collapsed-by-default `impl/` folder (`SEQ` sequence, `STA` state machine, `CLS` class contract, `DATA` data contract). Open annotation counts roll up to parent directories (e.g., `memory/ 35`), pointing straight to structural hotspots.
- **Node drill-down & browser-style history**: binding native Mermaid `click` links highlights drillable nodes with a blue border and a `↗` badge—clicking jumps straight into the child diagram and expands its `impl/` folder. Top-left **`← / →`** buttons provide full back/forward history.
- **Current-state X-ray**: launching an evolution first scans all 29 existing diagrams under `memory/`, attaching 37 structural findings directly onto the source diagrams. In Figure 6-1, the pink dashed frame **`#1 Accidental`** highlights the parallel Team/Role sub-domains and dual storage entry points, while the amber dashed frame **`#2 Design Issue`** frames the split state boundary between the management UI and role card.

---

### 6.2 On-Canvas Multi-Agent Collaboration: Annotations as Work Orders

In multi-agent engineering, review notes buried in chat scrolls get lost the moment a session resets. `arch-model` moves the entire **Design → Review → Implement → Verify** cycle onto the canvas itself.

![Figure 6-2: Anchored canvas review popover — named multi-agent authorship, code and target references, and multi-turn threaded replies](../images/arch-02-canvas-review-popover.png)

In Figure 6-2, clicking the **`#1 Accidental`** badge opens an anchored popover right beside the framed nodes—showing the annotation kind, author role (`AI · architect`), bound nodes (`@Team @Role @Store`), source locations, and target convergence plan. Reviewers can reply inline to build threads, mark threads resolved, or delete them.

Three design choices power this workflow:

1. **Plain Mermaid tail-comment persistence**: annotations and replies serialize as standard `%% @review` / `%% @reply` comments at the bottom of each `.mmd` file, so any agent reading the diagram immediately sees the full thread. Git diff views automatically filter these comment lines out.
2. **7 semantic engineering annotation kinds**:

| Kind | Purpose |
| :--- | :--- |
| **Design Note (`proposal`)** | Explains design intent, boundary choices, and key trade-offs |
| **Pending Impl (`impl`)** | Two-stage gate work order: marks pending code scope in Stage 1, closed after Stage 2 verification passes |
| **Decision (`question`)** | Flags boundary choices or trade-offs awaiting human sign-off |
| **Design Issue (`design`)** | Calls out logical contradictions, layer violations, or missing state exits |
| **Commonality (`commonality`)** | Marks isomorphic duplicated skeletons to drive abstraction and code convergence |
| **Accidental (`accidental`)** | Flags pass-through shells, low-value layers, or pure complexity relocation |
| **Drift / Blocker (`drift`)** | Records code-model mismatch, hidden persistence, or implementation blockers |

3. **Spatial framing & chat handoff**: beyond single- and multi-node dashed frames, sequence diagrams support horizontal step-range framing (e.g., `#1-#9`). Toggle **Annotate** in the header to drop notes directly on the canvas, or click **Send to chat** in the **Threads** panel to bundle annotations and replies back into the main session.

---

### 6.3 Evolution Lens: Comparing "Current vs. Target" in Place

Click **Evolve** in the top bar, choose your scope and evolution lever (**Localize boundaries / Question edge rules / Allow model shift**), and the plugin automatically attaches open human annotations on the canvas and invokes `arch-evolve` to generate target candidates inside `.arch/.evolve/<proposal>/`.

As soon as a proposal lands on disk, the **Evolution Lens** lights up along the top bar. Selecting **`✦ Recommended · Single-Scope Memory Kernel`** transforms the exact same `.arch/memory/context.mmd` into its target state in place:

![Figure 6-3: Evolution Lens — left tree filtered to Proposal diff showing NEW / EV / Removed badges, with added, evolved, and removed nodes highlighted on the canvas](../images/arch-03-evolution-lens.png)

Comparing Figure 6-1 and Figure 6-3 side by side:

- **Tree-level structural delta**: switching the left tree to **`Proposal diff (39)`** marks **18 redundant diagrams** across the parallel `scope-store/`, `settings-proto...`, `team-memory/`, and `role-memory/` trees as **`Removed`**; newly converged modules (`kernel/`, `management/`) show **`NEW`**; updated injection/projection diagrams show **`EV`**; untouched domains transparently fall back to Current (`M`).
- **Node-level visual diff on the canvas**: the two parallel stacks collapse into green `+` dashed new modules (**Scope Memory Kernel**, **Optional Scope Catalog Port**, **Retrospective & Memory Tool Surface**, **Compaction Experience Adapter**) and orange `~` evolved modules (**Session Memory Projection**, **Unified Memory Management Surface**, **User-Level Scoped Memory Store**). All four eliminated legacy nodes appear in the red **`Removed nodes: -Retro -Team -Role -RoleCard`** banner at the top.
- **Same diff surface for everyday Git reviews**: when reviewing PRs or verifying refactors, the board diffs workspace `.arch/*.mmd` files against Git `HEAD`—marking `A / M` files with a **Changed** filter, rendering `+ / ~` node badges (hover for before → after), and switching cleanly across **`Diagram / Source / Diff`** views.

---

### 6.4 Complexity Ledger & Edge-Rule Verdicts

Clicking the summary bar beneath the Evolution Lens expands the full **Complexity Ledger & Edge Constraints** panel:

![Figure 6-4: Complexity Ledger and Edge Constraints — three-column architectural accounting plus interactive Keep / Cut / Discuss verdicts with node jump](../images/arch-04-complexity-ledger.png)

In Figure 6-4, `memory-scope-kernel` lays every trade-off on the table across three ledger columns and an interactive decision list:

- **Three-column Complexity Ledger**:
  - **Eliminated `A_arch` (×4)**: removes the parallel Team/Role storage and protocol stacks, eliminates the duplicated self-compaction write engine, decouples foreign session event format parsing, and merges the Role Card and Settings draft state machines.
  - **Localized `E_core` (×5)**: encapsulates per-scope serialization, atomic persistence with cache fallback, frozen prefix + anchored tail append, and permission/read-only embedding policies inside a handful of deep modules.
  - **New Abstraction Tax (×4)**: explicitly prices every newly introduced concept (Scope Memory Kernel, Host Session Scope Port, Unified Management Surface, Bounded Batch Write Plan) so reviewers can judge whether the abstraction pays for itself.
- **Item-by-item edge-rule verdicts**: **Edge Constraints (`E_edge`)** lists high-cost legacy behaviors alongside their concrete architectural cost—for instance, "auto-invoking a model after compaction to distill generic role experience and write asynchronously" drags in model routing, prompt building, action parsing, bounded-batch policy, and non-blocking warning branches. Click **`↗ Locate`** to jump straight to the affected module on the canvas, then click **`Keep` / `Cut` / `Discuss`** to persist the verdict and feed it back into the session to refine the proposal.
- **Approval lock & convergence tracking**: once aligned, click **`✓ Approve Evolution`** to lock the target blueprint and begin incremental implementation. As code and formal diagrams advance, the top bar continuously diffs formal `.arch/` against `M*`, displaying **`N diagrams left`** until **`Converged`**, at which point you archive and clean the sandbox—or click **`Discard`** anytime to exit cleanly.

---

### 6.5 Three-Pane Companion Chat & Voice Input

Switching back to a separate chat page just to explain "which diagram and which node I was looking at" breaks flow. Click **Chat** in the header to open a resizable **Main Agent Chat** dock beside the canvas, completing the three-pane workbench:

![Figure 6-5: Three-pane workbench — left directory tree, center evolution canvas, right companion Main Agent Chat dock with voice input](../images/arch-05-three-pane-chat-voice.png)

- **Live main-session sync**: mirrors the active session stream directly (streaming text, collapsible reasoning, compact tool summaries, and a stop control). In Figure 6-5, the main agent has just finished the `memory-scope-kernel` proposal and independent review, summarizing the convergence plan and edge rules awaiting human sign-off.
- **Canvas-anchored selection context**: selected nodes and diagrams attach cleanly to the composer above the input box (e.g., `.arch/memory/context.mmd` in Figure 6-5). Whenever the agent updates `.arch/`, the center canvas hot-reloads automatically.
- **Open-interface voice input**: talking through architectural trade-offs is often faster than typing. The voice input adapts across a three-tier cascade: **DSH Native Speech** → **any OpenAI `/v1/audio/transcriptions`-compatible endpoint** (cloud or self-hosted local GPU running Qwen3-ASR / Whisper / SenseVoice, keeping audio on-device) → **Browser Web Speech API**.
- **Diagram-aware hotword boosting**: on every transcription request, the plugin extracts node IDs, filenames, and camelCase technical terms from the active diagram into the `prompt` field as hotwords, sharpening recognition of mixed-language technical terms (like `MemoryKernel`, `context.mmd`, `SSE`). Enable auto-send to click nodes and speak edits hands-free.

---

### 6.6 Real-World Self-Hosting Case Studies

The three before/after comparisons below come from actual refactors of `arch-model` itself and its host repository—showing directly how each domain's structure transformed.

#### 1. Cross-Project Memory Domain (`memory/`)

The module followed throughout Sections 6.1–6.5. Team conventions and role lessons share the exact same essence ("store scoped experience, inject on demand into conversations"), yet historical iterations split them into two parallel stacks while coupling directly to external session event formats. After convergence, Team and Role reduce to scope configurations inside a single kernel, cross-domain identity arrives through a host port, and high-cost branches like post-compaction LLM distillation surface as explicit edge rules for human sign-off.

![Figure 6-6: Cross-project memory domain before vs. after refactor](../images/arch-06-case-memory.png)

#### 2. `arch-model` Plugin Self-Architecture

`arch-model` renders `.arch/*.mmd` files into an interactive board, persists inline annotations, overlays evolution sandboxes, and bridges the main chat session. During rapid early iteration, file I/O, annotation parsing, and UI state piled into monolithic files, while the canvas, popover, and threads panel each duplicated annotation write-back logic. Through self-hosted evolution, duplicated write paths collapsed into a single Review Ledger protocol, monolithic services split into orthogonal deep modules, and independent code-model verification caught and removed hidden persistence and symlink-escape bugs directly from the source.

![Figure 6-7: arch-model self-architecture before vs. after refactor](../images/arch-07-case-arch-model.png)

#### 3. Multi-Agent Team Orchestration Domain (`agent-team/`)

In DeepSeek Harness, users can hire and fire persistent role sub-agents inside an AI team. Firing a role must wait for in-flight turns to finish before asynchronously reclaiming sub-agent and orphan resources, while separating "who can edit role configuration" from "what capabilities a sub-agent can call at runtime." Before refactoring, cleanup and state resets were scattered across multiple controller entry points with permissions bundled into a single coarse gate. After refactoring, cleanup unified behind a single admission coordinator, independent review intercepted shallow pass-through wrappers and over-generalized generics introduced in the AI's first pass, and permissions split into two orthogonal contracts wired cleanly through to the linked memory domain.

![Figure 6-8: Multi-agent team orchestration domain before vs. after refactor](../images/arch-08-case-agent-team.png)

> Across all three multi-dozen-file refactors, the human architect stayed on a single canvas reviewing topology, complexity ledgers, and review threads—deciding boundaries via companion chat and voice while keeping attention locked onto what actually determines system trajectory.

---

## 7. Installation & Quick Start

**`arch-model`** is prebuilt and open-sourced on GitHub: [`https://github.com/liupengfeiCk/arch-model`](https://github.com/liupengfeiCk/arch-model). Install it directly in DeepSeek Harness:

### Option 1: CLI Install (Web / TUI Profile)

```bash
# Install the latest release (defaults to the web profile; swap --profile for others)
dsh plugin --profile web add github:liupengfeiCk/arch-model
```

### Option 2: Web / Desktop Plugin Manager

1. Open **Plugins** in DeepSeek Harness Web or Desktop.
2. Click install and enter:
   ```text
   github:liupengfeiCk/arch-model
   ```
3. Restart the DSH server or Desktop app, then click **Arch** in the top-right corner of any session to open the multi-agent architecture board.

> **Upgrade & Uninstall**: re-run the `add` command and restart to upgrade; run `dsh plugin --profile web remove dsh-harness-arch-model-bundle` to uninstall (your repository's `.arch/*.mmd` diagrams remain untouched).

### Starter Prompts

Once installed, try these prompts to experience the full ADD workflow right away:

- **Model an existing repo & scan commonality debt**:
  `Analyze the core modules of this project following the arch-modeling skill, build an orthogonal two-layer architecture model under .arch/, and list any code commonality consolidation opportunities you find.`
- **Multi-agent independent review**:
  `Independently review the current .arch/ diagrams: run the language-independence test, flow-skeleton unification, and source-code parity audit, and append findings as %% @review annotations at the bottom of the relevant .mmd files.`
- **Zero-based architecture evolution**:
  `Run a zero-based architecture evolution on this system following the arch-evolve skill, write target proposals under .arch/.evolve/, and align with me on boundaries and edge-rule trade-offs.` *(Or click **Evolve** directly on the board.)*
- **Two-stage gated refactor**:
  `Proceed using the arch-modeling two-stage workflow: first update target diagrams under .arch/ and tag affected nodes with kind=impl without touching source code; once Stage 1 review passes, implement the changes and pass tests; finally complete the Stage 2 code-model parity audit and resolve all annotations.`
- **Interactive canvas + voice iteration**:
  Open any diagram full-screen, click **Chat** to expand the companion dock, click nodes on the canvas, and type or use **Voice** to iterate with the main agent while watching the diagram live-reload.
