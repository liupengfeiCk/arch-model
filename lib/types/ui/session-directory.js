/**
 * Local session directory selection for the client bundle.
 *
 * DSH 0.4 removed `@deepseek-ai/dsh-api-session-controller/client/directories`;
 * the list snapshot contract still carries the same three fallback layers.
 * Keep this structural (no controller import) so the client works on both
 * 0.3 and 0.4 and the precedence is directly testable.
 */
function projectedString(values, key) {
    if (values === undefined || values === null)
        return undefined;
    const value = Reflect.get(values, key);
    return typeof value === 'string' ? value : undefined;
}
/**
 * Resolve one session's directory from the `useSessions` list snapshot.
 * Precedence matches the removed DSH selector exactly:
 *   projectionsBySession[sessionId].values.workingDirectory
 *   -> byId[sessionId].projectionValues.workingDirectory
 *   -> byId[sessionId].cwd
 */
export function selectSessionDirectory(state, sessionId) {
    if (state === undefined)
        return undefined;
    const bySession = state.projectionsBySession?.[sessionId];
    const byRow = state.byId?.[sessionId];
    return projectedString(bySession?.values, 'workingDirectory')
        ?? projectedString(byRow?.projectionValues, 'workingDirectory')
        ?? byRow?.cwd;
}
