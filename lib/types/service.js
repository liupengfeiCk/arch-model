/**
 * Core application service for project architecture modeling (`.arch/`).
 * Mirrors `ArchModelService` and `ArchLocator` in `.arch/arch-model/class.mmd` & `.arch/arch-model/domain.mmd`.
 * @module dsh-harness-arch-model-bundle/service
 */
import { Service } from '@deepseek-ai/cordis';
import { ProposalOverlay, } from "./proposal-overlay.js";
import { ProposalLifecycle } from "./proposal-lifecycle.js";
import { ReviewLedger, } from "./review-ledger.js";
import { ViewQuery } from "./view-query.js";
import { ViewStream } from "./view-stream.js";
import { DiagramValidation } from "./diagram-validation.js";
import { WorkspaceStore, } from "./workspace-store.js";
export class ArchModelService extends Service {
    workspaceStore;
    proposalOverlay;
    proposalLifecycle;
    /** Read-only query/projection boundary shared with the wire adapter. */
    viewQuery;
    /** Review annotation ledger shared with the query and wire adapters. */
    reviewLedger;
    /** Live selection stream over the shared workspace watcher. */
    viewStream;
    /** Read-only validation of `.arch/**\/*.mmd` diagrams (parse then render). */
    diagramValidation;
    constructor(ctx, options) {
        super(ctx, 'archModel');
        this.workspaceStore = new WorkspaceStore(ctx, options);
        const reviewRef = {};
        this.proposalOverlay = new ProposalOverlay(this.workspaceStore, {
            countOpen: (mermaid) => {
                if (reviewRef.ledger === undefined) {
                    throw new Error('ReviewLedger is not initialized for proposal summaries.');
                }
                return reviewRef.ledger.countOpen(mermaid);
            },
        });
        this.reviewLedger = new ReviewLedger(this.workspaceStore, this.proposalOverlay);
        reviewRef.ledger = this.reviewLedger;
        this.proposalLifecycle = new ProposalLifecycle(this.proposalOverlay);
        this.viewQuery = new ViewQuery(this.workspaceStore, this.proposalOverlay, this.reviewLedger);
        this.viewStream = new ViewStream(this.workspaceStore, this.viewQuery);
        this.diagramValidation = new DiagramValidation(this.workspaceStore);
    }
    [Service.init]() {
        this.ctx.effect(() => () => {
            this.workspaceStore.dispose();
            void this.diagramValidation.dispose();
        });
    }
    /**
     * Read the full `.arch/` directory tree for a workspace, using its auto-discovered target root.
     * When `proposalId` is provided, overlays the sparse `.arch/.evolve/<proposalId>/` sandbox
     * onto current `.arch/` so the board can switch domains live between `现状 M` and `M*`.
     */
    async getTree(target, proposalId, signal) {
        return await this.viewQuery.getTree(target, proposalId, signal);
    }
    /**
     * Read one `.mmd` diagram under the auto-discovered `.arch/` (or overlaid from an evolution proposal).
     */
    async readDiagram(target, relativePath, proposalId, signal) {
        return await this.viewQuery.readDiagram(target, relativePath, proposalId, signal);
    }
    /** Append one `%% @review` annotation line to an existing `.mmd` diagram without altering diagram body. */
    async addAnnotation(target, relativePath, input, proposalId, signal) {
        return await this.reviewLedger.addAnnotation(target, relativePath, input, proposalId, signal);
    }
    /** Append a threaded `%% @reply` line under an existing `%% @review` annotation. */
    async replyAnnotation(target, relativePath, annotationId, input, proposalId, signal) {
        return await this.reviewLedger.replyAnnotation(target, relativePath, annotationId, input, proposalId, signal);
    }
    /** Update `status` (`open` | `resolved`) on a single `%% @review` line in-place. */
    async setAnnotationStatus(target, relativePath, annotationId, status, proposalId, signal) {
        return await this.reviewLedger.setAnnotationStatus(target, relativePath, annotationId, status, proposalId, signal);
    }
    /** Delete one `%% @review` annotation line (and all its replies) from an existing `.mmd` diagram. */
    async deleteAnnotation(target, relativePath, annotationId, proposalId, signal) {
        return await this.reviewLedger.deleteAnnotation(target, relativePath, annotationId, proposalId, signal);
    }
    /** Remove all `status=resolved` `%% @review` lines (and their replies) from an existing `.mmd` diagram. */
    async clearResolvedAnnotations(target, relativePath, proposalId, signal) {
        return await this.reviewLedger.clearResolvedAnnotations(target, relativePath, proposalId, signal);
    }
    /** Update a human `E_edge` adjudication verdict (`keep` | `cut` | `discuss` | `pending`) in `proposal.yml`. */
    async setEdgeVerdict(target, proposalId, edgeId, verdict, signal) {
        const normalizedTarget = typeof target === 'string' ? { workspaceRoot: target } : target;
        return await this.proposalLifecycle.setEdgeVerdict(normalizedTarget, proposalId, edgeId, verdict, signal);
    }
    /**
     * Lock a candidate evolution proposal as the approved target (`status: 'approved'`)
     * without overwriting formal `.arch/` or deleting existing `%% @review` annotations.
     */
    async approveProposal(target, proposalId, signal) {
        const normalizedTarget = typeof target === 'string' ? { workspaceRoot: target } : target;
        return await this.proposalLifecycle.approveProposal(normalizedTarget, proposalId, signal);
    }
    /** Discard one candidate proposal, or clear the entire `.arch/.evolve/` sandbox when `proposalId` is omitted. */
    async discardProposal(target, proposalId, signal) {
        const normalizedTarget = typeof target === 'string' ? { workspaceRoot: target } : target;
        await this.proposalLifecycle.discardProposal(normalizedTarget, proposalId, signal);
    }
    /** Resolve a target workspace or session to its unique workspace root. */
    async resolveWorkspaceRoot(target, signal) {
        return await this.workspaceStore.resolveWorkspaceRoot(target, signal);
    }
    /**
     * Validate `.arch/**\/*.mmd` diagrams without modifying them. Runs parse
     * then render for every selected diagram and returns every failure at once.
     */
    async checkDiagrams(target, scope, signal) {
        const normalizedTarget = typeof target === 'string' ? { workspaceRoot: target } : target;
        return await this.diagramValidation.validate(normalizedTarget, scope, signal);
    }
}
