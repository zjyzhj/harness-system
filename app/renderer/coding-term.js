/** G15：编码终端面板已移除；后台 PTY 仍由 core/coding-presence 驱动。保留空壳避免旧引用炸。 */
window.codingTermOpen = false;
window.showCodingTerm = function showCodingTerm() {};
window.hideCodingTerm = function hideCodingTerm() {};
window.refreshCodingTerm = function refreshCodingTerm() {};
