import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { ArchDiagramIcon } from "./ArchIcon.js";
import css from './ArchWebView.module.css';
export function ArchHeaderAction(props) {
    const { sessionId, openArchTab, t } = props;
    return (_jsxs("button", { type: "button", className: css.headerBtn, title: t('header.tooltip'), onClick: () => { openArchTab(sessionId); }, "data-arch-model-open": true, children: [_jsx(ArchDiagramIcon, { size: 14 }), _jsx("span", { children: t('header.button') })] }));
}
//# sourceMappingURL=ArchHeaderAction.js.map