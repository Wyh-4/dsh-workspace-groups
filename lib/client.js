window.__ModuleLoader__.load({
	id: "dsh-workspace-groups",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		const React = require("react");
		const h = React.createElement;

		/** Sidebar panel id: also the `main` slot key, so the row and the page share one identity. */
		const PANEL_ID = "workspace-groups";
		/** Row order among the shell's global panel rows (Plugins is 0, Schedule 10, Task board 20). */
		const PANEL_ORDER = 30;
		/** Exact route served by this plugin's host half. */
		const ROUTE = "/plugins/dsh-workspace-groups/state";
		/** Bumped whenever the browser half changes; the host records it, so a stale window
		 * (the app keeps running in the tray) can be told apart from a real bug. */
		const BUILD = "2026-12-05T18:25";

		//#region controller
		/**
		 * Thin client for the host half. Every mutation is one POST that returns the new
		 * state, so the grouping rules live only on the host and this side never drifts.
		 */
		function createController() {
			let state = { schema: 1, groups: [], assignments: {}, collapse: {} };
			let settings = { sidebar: "groups" };
			let phase = "loading";
			let error;
			// A failed *action* must not replace the tree with an error page: the tree is
			// still valid, only the last click did not land. Load failures do take over.
			let actionError;
			const listeners = new Set();
			const notify = () => {
				for (const listener of [...listeners]) listener();
			};
			const failLoad = (reason) => {
				error = reason instanceof Error ? reason.message : String(reason);
				phase = "error";
				notify();
			};
			const failAction = (reason) => {
				actionError = reason instanceof Error ? reason.message : String(reason);
				notify();
			};
			const controller = {
				subscribe(listener) {
					listeners.add(listener);
					return () => listeners.delete(listener);
				},
				getSnapshot() {
					return { state, phase, error, settings, actionError };
				},
				async load() {
					try {
						const response = await fetch(ROUTE, { headers: { accept: "application/json" } });
						if (!response.ok) throw new Error(`load failed: HTTP ${response.status}`);
						const body = await response.json();
						state = body.state ?? state;
						settings = body.settings ?? settings;
						error = undefined;
						phase = "ready";
						// Report this build once so the loaded version is verifiable from disk.
						if (state.lastClient?.build !== BUILD) {
							controller.dispatch({ type: "hello", payload: { build: BUILD } }, { quiet: true });
						}
					} catch (reason) {
						failLoad(reason);
						return;
					}
					notify();
				},
				async dispatch(action, options) {
					const quiet = options?.quiet === true;
					try {
						const response = await fetch(ROUTE, {
							method: "POST",
							headers: { "content-type": "application/json" },
							body: JSON.stringify(action),
						});
						const body = await response.json().catch(() => ({}));
						if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
						state = body.state ?? state;
						settings = body.settings ?? settings;
						error = undefined;
						actionError = undefined;
						phase = "ready";
						notify();
						// Returning the new state lets a caller chain a follow-up action
						// (create a group, then move the right-clicked project into it).
						return state;
					} catch (reason) {
						// A quiet call is a persistence attempt for something the UI already
						// applied locally (e.g. folding a row); it must not raise a banner.
						if (!quiet) failAction(reason);
						return undefined;
					}
				},
			};
			return controller;
		}
		//#endregion

		//#region buckets
		/**
		 * Bucket the host's workspace list through this plugin's assignments.
		 * Unknown workspaces are dropped here, which is what keeps the panel honest when a
		 * project is removed from DSH outside the plugin.
		 * @param state - the grouping state from the host
		 * @param workspaces - `{ workspaceId, path, title }` items from uiWorkspace
		 * @returns the group list plus the ungrouped tail
		 */
		function bucket(state, workspaces) {
			const byId = new Map(workspaces.map((workspace) => [workspace.workspaceId, workspace]));
			const assigned = new Map();
			for (const [workspaceId, assignment] of Object.entries(state.assignments ?? {})) {
				if (!byId.has(workspaceId)) continue;
				assigned.set(workspaceId, assignment);
			}
			const sortMembers = (workspaceIds) => {
				return workspaceIds
					.map((workspaceId) => ({ workspaceId, order: assigned.get(workspaceId)?.order ?? Number.MAX_SAFE_INTEGER }))
					.sort((a, b) => a.order - b.order)
					.map((entry) => byId.get(entry.workspaceId));
			};
			const groups = (state.groups ?? []).map((group) => {
				const members = [];
				for (const [workspaceId, assignment] of assigned) {
					if (assignment.groupId === group.id) members.push(workspaceId);
				}
				return {
					id: group.id,
					name: group.name,
					collapsed: state.collapse?.[group.id] === true,
					members: sortMembers(members),
				};
			});
			const known = new Set();
			for (const group of groups) for (const member of group.members) known.add(member.workspaceId);
			const ungroupedIds = workspaces.map((workspace) => workspace.workspaceId).filter((id) => !known.has(id));
			return { groups, ungrouped: sortMembers(ungroupedIds) };
		}
		//#endregion

		//#region styles
		const STYLE_ID = "dsh-workspace-groups/styles";
		const CSS = `
.wsg-root{display:flex;flex-direction:column;gap:14px;padding:20px 22px;height:100%;overflow:auto;font-size:13px;color:var(--dsw-alias-label-primary);box-sizing:border-box}
.wsg-head{display:flex;align-items:center;gap:10px}
.wsg-title{font-size:15px;font-weight:600;margin:0}
.wsg-hint{color:var(--dsw-alias-label-tertiary);font-size:12px}
.wsg-btn{appearance:none;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);border-radius:8px;padding:5px 10px;font:inherit;font-size:12px;cursor:pointer}
.wsg-btn:hover{border-color:var(--dsw-alias-label-dimmed)}
.wsg-group{border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-3);overflow:hidden}
.wsg-group.wsg-drop{border-color:var(--dsw-alias-brand-primary)}
.wsg-group-head{display:flex;align-items:center;gap:8px;padding:8px 10px;background:var(--dsw-alias-bg-layer-2);cursor:default}
.wsg-chev{width:16px;text-align:center;color:var(--dsw-alias-label-tertiary);cursor:pointer;user-select:none}
.wsg-name{font-weight:600;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wsg-count{color:var(--dsw-alias-label-tertiary);font-size:11px}
.wsg-tools{display:flex;gap:4px;opacity:0;transition:opacity .12s}
.wsg-group-head:hover .wsg-tools,.wsg-row:hover .wsg-tools{opacity:1}
.wsg-mini{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;font:inherit;font-size:12px;padding:2px 5px;border-radius:5px}
.wsg-mini:hover{background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary)}
.wsg-rows{display:flex;flex-direction:column}
.wsg-row{display:flex;align-items:center;gap:8px;padding:6px 10px 6px 26px;cursor:grab;border-top:1px solid var(--dsw-alias-border-l2)}
.wsg-row:hover{background:var(--dsw-alias-bg-module-platform)}
.wsg-row.wsg-drop{background:var(--dsw-alias-bg-module-platform);outline:1px dashed var(--dsw-alias-brand-primary);outline-offset:-1px}
.wsg-row-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wsg-row-path{color:var(--dsw-alias-label-tertiary);font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:38%}
.wsg-empty{color:var(--dsw-alias-label-tertiary);padding:8px 10px 8px 26px;font-size:12px}
.wsg-input{appearance:none;border:1px solid var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-2);color:inherit;border-radius:7px;padding:3px 7px;font:inherit;font-size:12px;min-width:0;flex:1}
.wsg-error{color:#d9534f;font-size:12px}
.wsg-side{display:flex;flex-direction:column;gap:2px;padding:4px 6px;font-size:13px;overflow:auto;box-sizing:border-box}
/* Text selection steals the drag gesture in a webview: keep rows unselectable. */
.wsg-side-head,.wsg-sw-head,.wsg-ss-row{user-select:none;-webkit-user-select:none}
.wsg-sw-head[draggable="true"]{-webkit-user-drag:element;cursor:grab}
.wsg-sw-head[draggable="true"]:active{cursor:grabbing}
.wsg-side-group{border-radius:8px}
.wsg-side-group.wsg-drop{background:var(--dsw-alias-bg-module-platform);outline:1px dashed var(--dsw-alias-brand-primary);outline-offset:-1px}
.wsg-side-group.wsg-drop-ready{outline:1px dashed var(--dsw-alias-border-l2);outline-offset:-1px}
.wsg-side-head{display:flex;align-items:center;gap:6px;padding:5px 6px;border-radius:6px;color:var(--dsw-alias-label-secondary)}
.wsg-side-head:hover{background:var(--dsw-alias-bg-module-platform)}
.wsg-side-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;color:var(--dsw-alias-label-primary)}
.wsg-sw{padding-left:12px}
.wsg-sw-head{display:flex;align-items:center;gap:6px;padding:4px 6px;border-radius:6px;cursor:pointer}
.wsg-sw-head:hover{background:var(--dsw-alias-bg-module-platform)}
.wsg-sw-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wsg-ss{padding-left:14px;display:flex;flex-direction:column}
.wsg-ss-row{display:flex;align-items:center;gap:6px;padding:3px 6px;border-radius:6px;color:var(--dsw-alias-label-secondary);cursor:pointer;overflow:hidden}
.wsg-ss-row:hover{background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary)}
.wsg-ss-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wsg-ss-actions{display:flex;align-items:center;gap:2px;opacity:0;transition:opacity .12s;flex:none}
.wsg-ss-row:hover .wsg-ss-actions{opacity:1}
.wsg-side-foot{padding:6px 8px;border-top:1px solid var(--dsw-alias-border-l2);margin-top:4px}
.wsg-side-head{cursor:pointer}
.wsg-chev-empty{opacity:.25;cursor:default}
.wsg-folder{flex:none;color:var(--dsw-alias-label-secondary)}
.wsg-ctx{position:fixed;z-index:9999;min-width:158px;padding:4px;border-radius:9px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l2);box-shadow:0 10px 28px rgba(0,0,0,.22);display:flex;flex-direction:column;gap:2px}
.wsg-ctx-item{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-primary);text-align:left;font:inherit;font-size:12px;padding:6px 9px;border-radius:6px;cursor:pointer;white-space:nowrap}
.wsg-ctx-item:hover{background:var(--dsw-alias-bg-module-platform)}
.wsg-creating{background:var(--dsw-alias-bg-module-platform)}
.wsg-open{opacity:0;transition:opacity .12s;flex:none}
.wsg-sw-head:hover .wsg-open{opacity:1}
.wsg-ghost{position:fixed;z-index:10000;pointer-events:none;padding:3px 8px;border-radius:7px;font-size:12px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-brand-primary);box-shadow:0 6px 18px rgba(0,0,0,.25);max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
`;
		function ensureStyle() {
			if (typeof document === "undefined") return;
			if (document.querySelector(`style[data-wsg-style]`) !== null) return;
			const tag = document.createElement("style");
			tag.dataset.wsgStyle = "";
			tag.dataset.plugin = "dsh-workspace-groups";
			tag.textContent = CSS;
			document.head.appendChild(tag);
		}
		//#endregion

		//#region components
		/** Sidebar row glyph: a folder tree, drawn at the shell's size. */
		function PanelIcon({ size }) {
			return h(
				"svg",
				{
					"data-dsh-panel-entry": PANEL_ID,
					viewBox: "0 0 16 16",
					width: size,
					height: size,
					fill: "none",
					stroke: "currentColor",
					strokeWidth: "1.3",
					strokeLinecap: "round",
					strokeLinejoin: "round",
					"aria-hidden": "true",
				},
				h("path", { d: "M2 4.5h4l1.2 1.5H14v6.5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z" }),
				h("path", { d: "M2 6.5h12" }),
			);
		}

		/** Resolve a dotted method path on a live service object, or undefined. */
		function methodAt(service, path) {
			let target = service;
			for (const key of path.slice(0, -1)) {
				if (target === undefined || target === null) return undefined;
				target = target[key];
			}
			const fn = target?.[path[path.length - 1]];
			return typeof fn === "function" ? { fn, target } : undefined;
		}

		/**
		 * Call the first dotted path that exists on the service. The host's workspace
		 * controller is the same object whether reached through the navigation service or
		 * a host-injected prop, so both shapes are tried instead of guessing one.
		 */
		function tryInvoke(service, paths, args) {
			for (const path of paths) {
				const found = methodAt(service, path);
				if (found === undefined) continue;
				Promise.resolve(found.fn.apply(found.target, args)).catch(() => {});
				return true;
			}
			return false;
		}

		/** Whether any of the dotted paths is callable right now (drives button visibility). */
		function canInvoke(service, paths) {
			return paths.some((path) => methodAt(service, path) !== undefined);
		}

		/** Where the host's workspace controller may expose its rename/delete operations. */
		const RENAME_PATHS = [
			["workspaces", "rename"],
			["renameWorkspace"],
		];
		const DELETE_PATHS = [
			["workspaces", "delete"],
			["deleteWorkspace"],
		];
		const CREATE_PATHS = [
			["workspaces", "create"],
			["createWorkspace"],
		];
		// Session operations live on either the navigation service or its workspace
		// controller depending on the host build; every candidate is tried in order.
		const SESSION_RENAME_PATHS = [
			["sessions", "rename"],
			["workspaces", "renameSession"],
			["renameSession"],
		];
		const SESSION_DELETE_PATHS = [
			["sessions", "delete"],
			["sessions", "remove"],
			["workspaces", "deleteSession"],
			["deleteSession"],
		];
		const SESSION_ARCHIVE_PATHS = [
			["archiveSession"],
			["workspaces", "archiveSession"],
			["sessions", "archive"],
		];
		const SESSION_PIN_PATHS = [
			["pinSession"],
			["workspaces", "pinSession"],
			["sessions", "pin"],
		];

		/**
		 * Pointer-based drag. The host runs in an Electron webview where HTML5 drag events
		 * cannot be trusted (a `dragstart` fires, then `dataTransfer.getData()` comes back
		 * empty on drop, so the move silently never happens). These helpers implement the
		 * gesture on plain mouse events plus coordinate hit-testing, which has no such gap.
		 */
		const DRAG_THRESHOLD_PX = 4;

		/** Nearest group container under a viewport coordinate, as a group id or the ungrouped sentinel. */
		function groupKeyAt(x, y) {
			if (typeof document === "undefined") return undefined;
			const element = document.elementFromPoint(x, y);
			const holder = element && typeof element.closest === "function" ? element.closest("[data-wsg-group]") : null;
			if (holder === null) return undefined;
			return holder.getAttribute("data-wsg-group") ?? undefined;
		}

		/** A store that never fires, for the case where a host service is missing. */
		const EMPTY_STORE = { subscribe: () => () => {}, getSnapshot: () => undefined };

		/** Call the first method the service actually exposes, ignoring a missing one. */
		function callFirst(service, names, ...args) {
			if (service === undefined || service === null) return;
			for (const name of names) {
				const target = service[name];
				if (typeof target === "function") {
					Promise.resolve(target.apply(service, args)).catch(() => {});
					return;
				}
			}
		}

		function useStore(store) {
			const [, force] = React.useReducer((value) => value + 1, 0);
			React.useEffect(() => store.subscribe(force), [store]);
			return store.getSnapshot ? store.getSnapshot() : undefined;
		}

		/** Inline rename/create input. Enter commits, Escape cancels, blur commits. */
		function NameInput({ initial, onCommit, onCancel }) {
			const [value, setValue] = React.useState(initial ?? "");
			const ref = React.useRef(null);
			React.useEffect(() => {
				if (ref.current) ref.current.focus();
			}, []);
			return h("input", {
				ref,
				className: "wsg-input",
				value,
				onChange: (event) => setValue(event.target.value),
				onKeyDown: (event) => {
					if (event.key === "Enter") {
						event.preventDefault();
						onCommit(value);
					}
					if (event.key === "Escape") {
						event.preventDefault();
						onCancel();
					}
				},
				onBlur: () => onCommit(value),
			});
		}

		function ProjectRow({ workspace, onDropBefore, onOpen }) {
			return h(
				"div",
				{
					className: "wsg-row",
					draggable: true,
					title: workspace.path,
					onDragStart: (event) => {
						event.dataTransfer.setData("text/plain", workspace.workspaceId);
						event.dataTransfer.effectAllowed = "move";
					},
					onDragOver: (event) => {
						event.preventDefault();
						event.dataTransfer.dropEffect = "move";
					},
					onDrop: (event) => {
						event.preventDefault();
						event.stopPropagation();
						const workspaceId = event.dataTransfer.getData("text/plain");
						if (workspaceId !== "") onDropBefore(workspaceId);
					},
					onClick: () => onOpen(workspace.workspaceId),
				},
				h("span", { className: "wsg-row-name" }, workspace.title || workspace.path),
				h("span", { className: "wsg-row-path" }, workspace.path),
			);
		}

		/**
		 * The panel page. Receives the controller and the workspace service through the
		 * slot's `inject` share, so it never reaches into the host directly.
		 */
		function WorkspaceGroupsPanel({ controller, uiWorkspace }) {
			const { state, phase, error, settings, actionError } = useStore(controller);
			const sidebarMode = settings?.sidebar === "native" ? "native" : "groups";
			const workspaceStore = uiWorkspace?.workspaces?.list;
			const workspaceSnapshot = useStore(workspaceStore ?? { subscribe: () => () => {}, getSnapshot: () => undefined });
			const [creating, setCreating] = React.useState(false);
			const [renaming, setRenaming] = React.useState(null);
			const [dropTarget, setDropTarget] = React.useState(null);

			React.useEffect(() => {
				ensureStyle();
				controller.load();
			}, [controller]);

			const items = (workspaceSnapshot?.items ?? []).map((item) => ({
				workspaceId: item.workspaceId,
				path: item.path,
				title: item.title,
			}));
			const { groups, ungrouped } = bucket(state, items);
			const openWorkspace = (workspaceId) => {
				const target = uiWorkspace?.openWorkspace ?? uiWorkspace?.startSession;
				if (typeof target === "function") Promise.resolve(target.call(uiWorkspace, workspaceId)).catch(() => {});
			};

			// One atomic action: the host assigns and renumbers in a single transition, so a
			// drag never leaves the group visibly half-ordered.
			const moveTo = (workspaceId, groupId, index) => controller.dispatch({ type: "move", payload: { workspaceId, groupId, index } });

			const renderRows = (members, groupId) => {
				if (members.length === 0) return h("div", { className: "wsg-empty" }, "空分组 — 把项目拖进来");
				return members.map((workspace, index) =>
					h(ProjectRow, {
						key: workspace.workspaceId,
						workspace,
						onOpen: openWorkspace,
						onDropBefore: (draggedId) => {
							if (draggedId === workspace.workspaceId) return;
							moveTo(draggedId, groupId, index);
						},
					}),
				);
			};

			const header = h(
				"div",
				{ className: "wsg-head" },
				h("h2", { className: "wsg-title" }, "项目分组"),
				h("span", { className: "wsg-hint" }, `${groups.length} 组 · ${ungrouped.length} 个未分组`),
				h("span", { style: { flex: 1 } }),
				h("button", { className: "wsg-btn", onClick: () => setCreating(true) }, "＋ 新分组"),
			);

			if (phase === "loading") return h("div", { className: "wsg-root" }, header, h("div", { className: "wsg-hint" }, "加载中…"));
			if (phase === "error") {
				return h(
					"div",
					{ className: "wsg-root" },
					header,
					h("div", { className: "wsg-error" }, `读取分组失败：${error ?? "未知错误"}`),
					h("div", { className: "wsg-hint" }, "确认插件已在本 profile 启用，然后重试。"),
					h("button", { className: "wsg-btn", onClick: () => controller.load() }, "重试"),
				);
			}

			return h(
				"div",
				{ className: "wsg-root" },
				header,
				h("div", { className: "wsg-hint" }, "把项目拖进分组；组内拖动可排序。磁盘上的项目路径不会被修改。"),
				creating
					? h(
							"div",
							{ className: "wsg-group-head" },
							h("span", { className: "wsg-name" }, "新分组名称"),
							h(NameInput, {
								initial: "",
								onCommit: (value) => {
									setCreating(false);
									if (String(value ?? "").trim() !== "") controller.dispatch({ type: "createGroup", payload: { name: value } });
								},
								onCancel: () => setCreating(false),
							}),
						)
					: null,
				groups.map((group) =>
					h(
						"div",
						{
							key: group.id,
							className: `wsg-group${dropTarget === group.id ? " wsg-drop" : ""}`,
						},
						h(
							"div",
							{
								className: "wsg-group-head",
								onDragOver: (event) => {
									event.preventDefault();
									setDropTarget(group.id);
								},
								onDragLeave: () => setDropTarget((current) => (current === group.id ? null : current)),
								onDrop: (event) => {
									event.preventDefault();
									setDropTarget(null);
									const workspaceId = event.dataTransfer.getData("text/plain");
									if (workspaceId !== "") moveTo(workspaceId, group.id, group.members.length);
								},
							},
							h(
								"span",
								{
									className: "wsg-chev",
									onClick: () => controller.dispatch({ type: "setCollapsed", payload: { id: group.id, collapsed: !group.collapsed } }),
								},
								group.collapsed ? "▸" : "▾",
							),
							renaming === group.id
								? h(NameInput, {
										initial: group.name,
										onCommit: (value) => {
											setRenaming(null);
											if (String(value ?? "").trim() !== "" && value !== group.name) {
												controller.dispatch({ type: "renameGroup", payload: { id: group.id, name: value } });
											}
										},
										onCancel: () => setRenaming(null),
									})
								: h(
										"span",
										{
											className: "wsg-name",
											title: "双击重命名",
											onDoubleClick: () => setRenaming(group.id),
										},
										group.name,
									),
							h("span", { className: "wsg-count" }, String(group.members.length)),
							h(
								"span",
								{ className: "wsg-tools" },
								h("button", { className: "wsg-mini", onClick: () => setRenaming(group.id) }, "重命名"),
								h(
									"button",
									{
										className: "wsg-mini",
										onClick: () => controller.dispatch({ type: "deleteGroup", payload: { id: group.id } }),
									},
									"删除",
								),
							),
						),
						group.collapsed ? null : h("div", { className: "wsg-rows" }, renderRows(group.members, group.id)),
					),
				),
				h(
					"div",
					{
						className: `wsg-group${dropTarget === "__ungrouped__" ? " wsg-drop" : ""}`,
					},
					h(
						"div",
						{
							className: "wsg-group-head",
							onDragOver: (event) => {
								event.preventDefault();
								setDropTarget("__ungrouped__");
							},
							onDragLeave: () => setDropTarget((current) => (current === "__ungrouped__" ? null : current)),
							onDrop: (event) => {
								event.preventDefault();
								setDropTarget(null);
								const workspaceId = event.dataTransfer.getData("text/plain");
								if (workspaceId !== "") moveTo(workspaceId, null, 0);
							},
						},
						h("span", { className: "wsg-chev" }, "▾"),
						h("span", { className: "wsg-name" }, "未分组"),
						h("span", { className: "wsg-count" }, String(ungrouped.length)),
					),
					h("div", { className: "wsg-rows" }, renderRows(ungrouped, null)),
				),
				actionError ? h("div", { className: "wsg-error" }, actionError) : null,
				h(
					"div",
					{ className: "wsg-side-foot" },
					h("span", { className: "wsg-hint" }, sidebarMode === "native" ? "左侧栏：宿主原生列表" : "左侧栏：分组视图"),					h(
						"button",
						{
							className: "wsg-mini",
							style: { marginLeft: 8 },
							onClick: () =>
								controller.dispatch({
									type: "setSidebarMode",
									payload: { sidebar: sidebarMode === "native" ? "groups" : "native" },
								}),
						},
						sidebarMode === "native" ? "切回分组视图" : "切回原生列表",
					),
				),
			);
		}
		//#endregion

		/**
		 * The takeover view: replaces the host's flat workspace list in the left sidebar.
		 *
		 * It renders one level of groups, each holding workspaces, each workspace holding
		 * its own conversations. Everything it shows comes from the host's own workspace
		 * and session services; the only thing added is which group a workspace sits in.
		 */
		/** Small folder glyph for a group row: closed vs open. */
		function FolderIcon({ open }) {
			return h(
				"svg",
				{
					className: "wsg-folder",
					viewBox: "0 0 16 16",
					width: 14,
					height: 14,
					fill: "none",
					stroke: "currentColor",
					strokeWidth: "1.3",
					strokeLinecap: "round",
					strokeLinejoin: "round",
					"aria-hidden": "true",
				},
				h("path", { d: "M2 4.5h4l1.2 1.5H14v6.5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z" }),
				open ? h("path", { d: "M2 6.5h12" }) : null,
			);
		}

		function WorkspaceGroupsSidebar({ controller, uiWorkspace }) {
			const { state, phase, error, actionError } = useStore(controller);
			const workspaceStore = uiWorkspace?.workspaces?.list;
			const sessionStore = uiWorkspace?.sessions?.list;
			const workspaceSnapshot = useStore(workspaceStore ?? EMPTY_STORE);
			const sessionSnapshot = useStore(sessionStore ?? EMPTY_STORE);
			const [dropTarget, setDropTarget] = React.useState(null);
			// Pointer drag: {id, x, y, over} while a project is being dragged.
			const [pointerDrag, setPointerDrag] = React.useState(null);
			const dragRef = React.useRef(null);
			const suppressClickRef = React.useRef(0);
			const [renamingWs, setRenamingWs] = React.useState(null);
			const [renamingSession, setRenamingSession] = React.useState(null);
			// Row folding is applied locally first so it works on every host build, then
			// mirrored to the profile so it survives a restart when the host accepts it.
			const [localCollapse, setLocalCollapse] = React.useState({});
			const [renamingGroup, setRenamingGroup] = React.useState(null);
			const [confirmDelete, setConfirmDelete] = React.useState(null);
			const [menu, setMenu] = React.useState(null);
			const [creating, setCreating] = React.useState(null);
			const canRename = canInvoke(uiWorkspace, RENAME_PATHS);
			const canDelete = canInvoke(uiWorkspace, DELETE_PATHS);
			const canCreate = canInvoke(uiWorkspace, CREATE_PATHS);
			const [addingProject, setAddingProject] = React.useState(false);

			React.useEffect(() => {
				ensureStyle();
				controller.load();
			}, [controller]);

			// Dismiss the context menu on any outside press.
			React.useEffect(() => {
				if (menu === null) return undefined;
				const close = () => setMenu(null);
				document.addEventListener("mousedown", close);
				return () => document.removeEventListener("mousedown", close);
			}, [menu]);

			// The pointer drag gesture: starts only after the threshold, follows the cursor,
			// and commits to whatever group is under the release point.
			React.useEffect(() => {
				if (typeof window === "undefined") return undefined;
				const onMove = (event) => {
					const state_ = dragRef.current;
					if (state_ === null) return;
					const movedX = Math.abs(event.clientX - state_.startX);
					const movedY = Math.abs(event.clientY - state_.startY);
					if (!state_.active) {
						if (movedX < DRAG_THRESHOLD_PX && movedY < DRAG_THRESHOLD_PX) return;
						state_.active = true;
					}
					const over = groupKeyAt(event.clientX, event.clientY);
					setPointerDrag({ id: state_.id, x: event.clientX, y: event.clientY, over });
				};
				const onUp = (event) => {
					const state_ = dragRef.current;
					dragRef.current = null;
					setPointerDrag(null);
					setDropTarget(null);
					if (state_ === null || !state_.active) return;
					// A completed drag must not also count as a click (which would open the
					// project or toggle it).
					suppressClickRef.current = Date.now() + 300;
					const key = groupKeyAt(event.clientX, event.clientY);
					if (key === undefined) return;
					const target = key === "__ungrouped__" ? null : key;
					controller.dispatch({
						type: "move",
						payload: { workspaceId: state_.id, groupId: target, index: Number.MAX_SAFE_INTEGER },
					});
				};
				window.addEventListener("mousemove", onMove);
				window.addEventListener("mouseup", onUp);
				return () => {
					window.removeEventListener("mousemove", onMove);
					window.removeEventListener("mouseup", onUp);
				};
			}, [controller]);

			const beginPointerDrag = (event, workspaceId) => {
				if (event.button !== 0) return;
				dragRef.current = { id: workspaceId, startX: event.clientX, startY: event.clientY, active: false };
			};
			const clickedRecently = () => Date.now() < suppressClickRef.current;

			const items = (workspaceSnapshot?.items ?? []).map((item) => ({
				workspaceId: item.workspaceId,
				path: item.path,
				title: item.title,
				// The takeover renders each workspace's conversations, so the session ids
				// must survive the projection; the panel does not need them.
				sessionIds: Array.isArray(item.sessionIds) ? item.sessionIds : [],
			}));
			const bySession = sessionSnapshot?.byId ?? {};
			const { groups, ungrouped } = bucket(state, items);
			const openWorkspace = (workspaceId) => callFirst(uiWorkspace, ["openWorkspace", "startSession"], workspaceId);
			const openSession = (sessionId) => callFirst(uiWorkspace, ["openSession"], sessionId);
			const moveTo = (workspaceId, groupId, index) =>
				controller.dispatch({ type: "move", payload: { workspaceId, groupId, index } });
			const setCollapsed = (key, collapsed) =>
				controller.dispatch({ type: "setCollapsed", payload: { id: key, collapsed } });

			// Create a group, then adopt the project that was right-clicked (VS Code's
			// "new folder from this item" shape). The new id is the one the previous state
			// did not have, so nothing has to be guessed from the name.
			const createGroup = async (name, adoptWorkspaceId) => {
				const text = String(name ?? "").trim();
				if (text === "") return;
				const before = new Set((state.groups ?? []).map((group) => group.id));
				const next = await controller.dispatch({ type: "createGroup", payload: { name: text } });
				if (next === undefined || adoptWorkspaceId === undefined) return;
				const created = (next.groups ?? []).find((group) => !before.has(group.id));
				if (created !== undefined) {
					await controller.dispatch({ type: "move", payload: { workspaceId: adoptWorkspaceId, groupId: created.id, index: 0 } });
				}
			};

			const openMenu = (event, kind, extra = {}) => {
				event.preventDefault();
				event.stopPropagation();
				setMenu({ x: event.clientX, y: event.clientY, kind, ...extra });
			};

			const canRenameSession =
				typeof uiWorkspace?.sessions?.using === "function" || canInvoke(uiWorkspace, SESSION_RENAME_PATHS);
			const canArchive = canInvoke(uiWorkspace, SESSION_ARCHIVE_PATHS);
			const canPin = canInvoke(uiWorkspace, SESSION_PIN_PATHS);
			const canDeleteSession = canInvoke(uiWorkspace, SESSION_DELETE_PATHS);
			const renameSession = async (sessionId, title) => {
				// Mirrors the host's own rename path: sessions.using(id, {source}, ref =>
				// ref.binding.session.rename(title)). The service does not expose a plain
				// renameSession, so the both shapes are tried.
				const sessions = uiWorkspace?.sessions;
				if (sessions && typeof sessions.using === "function") {
					try {
						const result = await sessions.using(
							sessionId,
							{ source: "workspaceOperation" },
							(reference) => reference.binding.session.rename(title),
						);
						if (result && result.ok === false) throw new Error(result.error?.message ?? "rename rejected");
						return;
					} catch {}
				}
				tryInvoke(uiWorkspace, SESSION_RENAME_PATHS, [sessionId, title]);
			};

			const sessionsOf = (workspace) => {
				// Key by the workspace's own id list rather than by a field on the summary:
				// the summary shape is the session store's business, the id list is ours.
				const ids = Array.isArray(workspace.sessionIds) ? workspace.sessionIds : [];
				return ids.map((id) => ({ id, summary: bySession[id] })).filter((entry) => entry.summary !== undefined);
			};

			const renderWorkspace = (workspace, groupId) => {
				const sessions = sessionsOf(workspace);
				const rowKey = "ws:" + workspace.workspaceId;
				// Local state wins (works on every host build); the persisted value is the
				// fallback for a row that has never been folded in this session.
				const collapsed = localCollapse[workspace.workspaceId] ?? state.collapse?.[rowKey] === true;
				const fold = (next) => {
					setLocalCollapse((previous) => ({ ...previous, [workspace.workspaceId]: next }));
					controller.dispatch(
						{ type: "setCollapsed", payload: { id: rowKey, collapsed: next } },
						{ quiet: true },
					);
				};
				return h(
					"div",
					{ key: workspace.workspaceId, className: "wsg-sw" },
					h(
						"div",
						{
							className: "wsg-sw-head",
							title: workspace.path,
							onMouseDown: (event) => beginPointerDrag(event, workspace.workspaceId),
							onContextMenu: (event) => openMenu(event, "workspace", { workspaceId: workspace.workspaceId }),
						},
						sessions.length === 0
							? h("span", { className: "wsg-chev wsg-chev-empty" }, "·")
							: h(
									"span",
									{
										className: "wsg-chev",
										title: collapsed ? "展开会话" : "收纳会话",
										onClick: (event) => {
											event.stopPropagation();
											event.preventDefault();
											fold(!collapsed);
										},
									},
									collapsed ? "▸" : "▾",
								),
						renamingWs === workspace.workspaceId
							? h(NameInput, {
									initial: workspace.title || "",
									onCommit: (value) => {
										setRenamingWs(null);
										const title = String(value ?? "").trim();
										if (title !== "") tryInvoke(uiWorkspace, RENAME_PATHS, [workspace.workspaceId, title]);
									},
									onCancel: () => setRenamingWs(null),
								})
							: h(
									"span",
									{
										className: "wsg-sw-name",
										// VS Code habit: clicking a folder toggles it. Opening the project
										// stays available on double-click and on the explicit 打开 button.
										onClick: () => {
											if (clickedRecently()) return;
											if (sessions.length > 0) fold(!collapsed);
											else openWorkspace(workspace.workspaceId);
										},
										onDoubleClick: () => openWorkspace(workspace.workspaceId),
									},
									workspace.title || workspace.path,
								),
						h(
							"button",
							{
								className: "wsg-mini wsg-open",
								title: "打开项目",
								onClick: (event) => {
									event.stopPropagation();
									openWorkspace(workspace.workspaceId);
								},
							},
							"↗",
						),
						// A visible, drag-free way to move the project: opens the group picker
						// right at the button, so grouping never depends on DnD working.
						h(
							"button",
							{
								className: "wsg-mini wsg-open",
								title: "移动到分组",
								onClick: (event) => {
									event.stopPropagation();
									const box = event.currentTarget.getBoundingClientRect();
									setMenu({
										x: Math.round(box.left),
										y: Math.round(box.bottom + 4),
										kind: "workspace",
										workspaceId: workspace.workspaceId,
									});
								},
							},
							"⇄",
						),
						h("span", { className: "wsg-count" }, String(sessions.length)),
					),
					collapsed || sessions.length === 0
						? null
						: h(
								"div",
								{ className: "wsg-ss" },
								sessions.map((entry) =>
									renamingSession === entry.id
										? h(NameInput, {
												key: entry.id,
												initial: entry.summary.title || "",
												onCommit: (value) => {
													setRenamingSession(null);
													const title = String(value ?? "").trim();
													if (title !== "") renameSession(entry.id, title);
												},
												onCancel: () => setRenamingSession(null),
											})
										: h(
												"div",
												{
													key: entry.id,
													className: "wsg-ss-row",
													title: entry.summary.title || "",
													onClick: () => openSession(entry.id),
													// Session operations (rename / archive / pin / delete) used to
													// come from the host row; they come back through this menu.
													onContextMenu: (event) => openMenu(event, "session", { sessionId: entry.id }),
												},
												h("span", { className: "wsg-ss-title" }, entry.summary.title || "未命名会话"),
												// The host's own row-action seat cannot be reused here: a shadowing
												// entry may only renderSlot() the children IT declared, and those
												// seats belong to the entry that declared them (renderer throws
												// SlotOwnershipError otherwise). So the same operations are
												// re-exposed against the host's real service methods instead.
												canArchive || canPin || canDeleteSession
													? h(
															"span",
															{ className: "wsg-ss-actions", onClick: (event) => event.stopPropagation() },
															canArchive
																? h(
																		"button",
																		{
																			className: "wsg-mini",
																			title: "归档会话",
																			onClick: () => tryInvoke(uiWorkspace, SESSION_ARCHIVE_PATHS, [entry.id]),
																		},
																		"归档",
																	)
																: null,
															canPin
																? h(
																		"button",
																		{
																			className: "wsg-mini",
																			title: "置顶会话",
																			onClick: () => tryInvoke(uiWorkspace, SESSION_PIN_PATHS, [entry.id]),
																		},
																		"置顶",
																	)
																: null,
															canDeleteSession
																? h(
																		"button",
																		{
																			className: "wsg-mini",
																			title: "删除会话",
																			onClick: () => tryInvoke(uiWorkspace, SESSION_DELETE_PATHS, [entry.id]),
																		},
																		"删除",
																	)
																: null,
														)
													: null,
											),
								),
							),
				);
			};

			const renderGroup = (groupId, name, members, collapsible = true) => {
				const collapsed = collapsible && state.collapse?.[groupId] === true;
				const key = groupId ?? "__ungrouped__";
				return h(
					"div",
					{
						key,
						// Hit-test anchor for the pointer drag: whatever group block is under the
						// cursor at mouseup receives the project.
						"data-wsg-group": key,
						className: `wsg-side-group${pointerDrag ? " wsg-drop-ready" : ""}${pointerDrag?.over === key ? " wsg-drop" : ""}`,
					},
					h(
						"div",
						{
							className: "wsg-side-head",
							onClick: () => {
								if (clickedRecently()) return;
								if (collapsible) setCollapsed(groupId, !collapsed);
							},
							onContextMenu: (event) =>
								openMenu(event, groupId === null ? "root" : "group", { groupId }),
						},
						h("span", { className: "wsg-chev" }, collapsible ? (collapsed ? "▸" : "▾") : "·"),
						h(FolderIcon, { open: !collapsed }),
						renamingGroup === groupId && groupId !== null
							? h(NameInput, {
									initial: name,
									onCommit: (value) => {
										setRenamingGroup(null);
										const text = String(value ?? "").trim();
										if (text !== "" && text !== name) {
											controller.dispatch({ type: "renameGroup", payload: { id: groupId, name: text } });
										}
									},
									onCancel: () => setRenamingGroup(null),
								})
							: h("span", { className: "wsg-side-name" }, name),
						h("span", { className: "wsg-count" }, String(members.length)),
					),
					collapsed ? null : members.map((workspace) => renderWorkspace(workspace, groupId)),
				);
			};

			const renderMenu = () => {
				if (menu === null) return null;
				const rows = [];
				if (menu.kind === "group" || menu.kind === "workspace") {
					rows.push(["新建分组…", () => { setMenu(null); setCreating({ adopt: menu.kind === "workspace" ? menu.workspaceId : undefined }); }]);
				}
				if (menu.kind === "group") {
					rows.push(["重命名分组", () => { setMenu(null); setRenamingGroup(menu.groupId); }]);
					rows.push(["删除分组", () => { setMenu(null); controller.dispatch({ type: "deleteGroup", payload: { id: menu.groupId } }); }]);
				}
				if (menu.kind === "workspace") {
					// Guaranteed path even when drag is flaky in the host's webview.
					for (const group of state.groups ?? []) {
						rows.push([
							`移到「${group.name}」`,
							() => { setMenu(null); moveTo(menu.workspaceId, group.id, Number.MAX_SAFE_INTEGER); },
						]);
					}
					rows.push(["移出分组", () => { setMenu(null); moveTo(menu.workspaceId, null, 0); }]);
					if (canRename) rows.push(["重命名工作区", () => { setMenu(null); setRenamingWs(menu.workspaceId); }]);
					if (canDelete) {
						rows.push([
							confirmDelete === menu.workspaceId ? "确认移除？" : "从 DSH 移除",
							() => {
								const id = menu.workspaceId;
								setMenu(null);
								if (confirmDelete === id) {
									setConfirmDelete(null);
									tryInvoke(uiWorkspace, DELETE_PATHS, [id]);
									return;
								}
								setConfirmDelete(id);
							},
						]);
					}
				}
				if (menu.kind === "session") {
					const sessionId = menu.sessionId;
					rows.push(["打开会话", () => { setMenu(null); openSession(sessionId); }]);
					if (canRenameSession) {
						rows.push(["重命名会话", () => { setMenu(null); setRenamingSession(sessionId); }]);
					}
					if (canInvoke(uiWorkspace, SESSION_PIN_PATHS)) {
						rows.push(["置顶会话", () => { setMenu(null); tryInvoke(uiWorkspace, SESSION_PIN_PATHS, [sessionId]); }]);
					}
					if (canInvoke(uiWorkspace, SESSION_ARCHIVE_PATHS)) {
						rows.push(["归档会话", () => { setMenu(null); tryInvoke(uiWorkspace, SESSION_ARCHIVE_PATHS, [sessionId]); }]);
					}
					if (canInvoke(uiWorkspace, SESSION_DELETE_PATHS)) {
						rows.push(["删除会话", () => { setMenu(null); tryInvoke(uiWorkspace, SESSION_DELETE_PATHS, [sessionId]); }]);
					}
				}
				if (menu.kind === "root") {
					rows.push(["新建分组…", () => { setMenu(null); setCreating({ adopt: undefined }); }]);
					if (canCreate) rows.push(["添加项目…", () => { setMenu(null); setAddingProject(true); }]);
				}
				return h(
					"div",
					{ className: "wsg-ctx", style: { left: menu.x, top: menu.y }, onMouseDown: (event) => event.stopPropagation() },
					rows.map(([label, run]) => h("button", { key: label, className: "wsg-ctx-item", onClick: run }, label)),
				);
			};

			if (phase === "loading") return h("div", { className: "wsg-side" }, h("div", { className: "wsg-hint" }, "加载分组…"));
			if (phase === "error") {
				return h(
					"div",
					{ className: "wsg-side" },
					h("div", { className: "wsg-error" }, `分组读取失败：${error ?? "未知"}`),
					h("div", { className: "wsg-hint" }, "左侧栏暂时显示为空，点下面重试。"),
					h("button", { className: "wsg-mini", onClick: () => controller.load() }, "重试"),
				);
			}

			return h(
				"div",
				{
					className: "wsg-side",
					onContextMenu: (event) => openMenu(event, "root"),
				},
				groups.map((group) => renderGroup(group.id, group.name, group.members)),
				renderGroup(null, "未分组", ungrouped, false),
				addingProject
					? h(
							"div",
							{ className: "wsg-side-head wsg-creating" },
							h("span", { className: "wsg-chev wsg-chev-empty" }, "·"),
							h(NameInput, {
								initial: "",
								onCommit: (value) => {
									setAddingProject(false);
									const path = String(value ?? "").trim();
									// The host adopts an existing absolute directory; its own store
									// takes over from there, so no local bookkeeping is needed.
									if (path !== "") tryInvoke(uiWorkspace, CREATE_PATHS, [{ path }]);
								},
								onCancel: () => setAddingProject(false),
							}),
						)
					: null,
				creating === null
					? null
					: h(
							"div",
							{ className: "wsg-side-head wsg-creating" },
							h(FolderIcon, { open: true }),
							h(NameInput, {
								initial: "",
								onCommit: (value) => {
									const adopt = creating.adopt;
									setCreating(null);
									createGroup(value, adopt);
								},
								onCancel: () => setCreating(null),
							}),
						),
				h(
					"div",
					{ className: "wsg-side-foot" },
					canCreate
						? h(
								"button",
								{ className: "wsg-mini", title: "添加项目", onClick: () => setAddingProject(true) },
								"＋ 项目",
							)
						: null,
				),
				actionError ? h("div", { className: "wsg-error wsg-side-foot" }, actionError) : null,
				pointerDrag
					? h(
							"div",
							{ className: "wsg-ghost", style: { left: pointerDrag.x + 14, top: pointerDrag.y + 10 } },
							(items.find((item) => item.workspaceId === pointerDrag.id)?.title) || "移动中…",
						)
					: null,
				renderMenu(),
			);
		}


		function SafePanel(props) {
			try {
				return WorkspaceGroupsPanel(props);
			} catch (error) {
				return h(
					"div",
					{ className: "wsg-root" },
					h("div", { className: "wsg-error" }, `分组面板渲染失败：${(error && error.message) || error}`),
					h("div", { className: "wsg-hint" }, "其余功能不受影响。可以把这段信息反馈给插件作者。"),
				);
			}
		}

		/** Same isolation for the sidebar takeover: a render failure must not blank the shell. */
		function SafeSidebar(props) {
			try {
				return WorkspaceGroupsSidebar(props);
			} catch (error) {
				try {
					console.warn("[workspace-groups] sidebar render failed", error);
				} catch {}
				return null;
			}
		}

		/** Services this client half needs before it can register anything. */
		const inject = ["slots", "uiWorkspace"];

		function apply(ctx, config) {
			// A plugin must never be able to break the host's boot: if any registration
			// below throws, the panel is simply absent instead of taking the app down.
			try {
				const controller = createController();
				const uiWorkspace = ctx.get("uiWorkspace");

				ctx.slots.inject("sidebar.panellist", () =>
					ctx.slots.register(
						{
							name: "sidebar.panellist",
							id: PANEL_ID,
							order: PANEL_ORDER,
							label: "分组",
						},
						PanelIcon,
					),
				);

				ctx.slots.inject("main", () =>
					ctx.slots.register(
						{
							name: "main",
							key: PANEL_ID,
							inject: () => ({ controller, uiWorkspace }),
						},
						SafePanel,
					),
				);

				// Takeover of the left sidebar's workspace list. The host registers that
				// single-occupancy seat at the default priority 0; a lower priority shadows it
				// ("lowest renders"), which is the supported way for a plugin to replace it.
				// Set `sidebar: "native"` in the plugin config to keep the host's own list.
				if (config?.sidebar !== "native") {
					// `inject` returns the disposer for everything its callback registered, which
					// is the documented way to retire an entry (register's own return value is not
					// part of that contract).
					let retire = undefined;
					retire = ctx.slots.inject("sidebar.workspaces", () =>
						ctx.slots.register(
							{
								name: "sidebar.workspaces",
								priority: -1,
								inject: () => ({ controller, uiWorkspace }),
							},
							SafeSidebar,
						),
					);
					// The host owns the config; once its first response arrives, honour
					// `sidebar: native` by retiring the takeover registration.
					let stop = undefined;
					stop = controller.subscribe(() => {
						if (retire === undefined || controller.getSnapshot().settings?.sidebar !== "native") return;
						retire();
						retire = undefined;
						if (typeof stop === "function") stop();
					});
				}
			} catch (error) {
				try {
					console.warn("[workspace-groups] registration failed:", error);
				} catch {}
			}
		}

		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
