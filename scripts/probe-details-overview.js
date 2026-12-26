await sleep(1500);
await shot('details-00-overview');
await sleep(400);
const rows = qa('[role="treeitem"]').slice(0, 30).map((n) => `${n.getAttribute('aria-level')}|${n.className}|${n.getAttribute('data-key') ?? n.getAttribute('data-outliner-key') ?? ''}|${n.textContent.trim().slice(0, 40)}`);
return { rows, tabs: qa('[role="tab"]').map((n) => n.textContent.trim()), attrs: q('[role="treeitem"]') ? [...q('[role="treeitem"]').attributes].map((a) => a.name) : [] };
