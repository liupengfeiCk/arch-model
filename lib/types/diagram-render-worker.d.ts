/**
 * Isolated Mermaid worker for `arch_diagram_check`.
 *
 * All JSDOM/global setup stays inside this worker process (thread), so the
 * host process never observes `window`, `document`, `mermaid` or bundle
 * globals. The main adapter terminates this worker on timeout/abort.
 */
export {};
