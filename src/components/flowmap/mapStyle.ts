/** Styles of the map (FlowMap.tsx). In a string like the rest of Home, so they load only with it. */
export const MAP_CSS = `
.fm { position: relative; isolation: isolate; overflow: hidden; border-radius: 28px; color: #fff; padding: 24px 28px 18px; background: radial-gradient(60% 90% at 50% 52%, #16227A 0%, #0A1036 62%, #070B26 100%); box-shadow: 0 28px 60px -30px rgba(10,16,54,0.9); -webkit-user-select: none; user-select: none; }
.fm-head { position: relative; z-index: 2; display: flex; justify-content: space-between; align-items: flex-start; gap: 18px; }
.fm-parts { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; align-items: flex-end; gap: 8px 26px; align-self: flex-end; margin-left: 12px; padding: 2px 0 2px 30px; border-left: 1px solid rgba(157,180,255,0.28); }
.fm-tag { flex: none; margin-left: auto; padding: 7px 14px; border-radius: 999px; border: 1px solid rgba(157,180,255,0.4); background: rgba(157,180,255,0.12); color: #C9D3FF; font-size: 13px; font-weight: 600; }
.fm-side { flex: 0 1 auto; max-width: 340px; margin-left: auto; display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 6px 10px; font-size: 13px; line-height: 1.45; color: #FFE2A8; text-align: right; }
.fm-stage { position: relative; margin: 0 -28px; }
.fm.wide .fm-stage { margin-top: -4px; }
.fm-wires { position: absolute; inset: 0; pointer-events: none; overflow: visible; }
.fm-ring { fill: none; stroke: #8FA6FF; stroke-width: 1.3; }
.fm-wire { fill: none; stroke: rgba(143,166,255,0.3); stroke-width: 1.5; transition: stroke 0.18s; }
.fm-wire.faint { stroke-dasharray: 3 7; }
.fm-wire.lit { stroke: #9DB4FF; stroke-width: 2.6; }
.fm-wire.go { stroke: #48E2A0; stroke-width: 3; stroke-dasharray: 9 8; animation: fm-run 0.7s linear infinite; }
@keyframes fm-run { to { stroke-dashoffset: -17; } }

.fm .fm-node { position: absolute; transform: translate(-50%, -50%); padding: 0; border: none; background: none; color: #fff; cursor: grab; touch-action: none; -webkit-tap-highlight-color: transparent; }
.fm .fm-node[aria-disabled="true"] { cursor: default; }
.fm.sample .fm-node { touch-action: manipulation; }
.fm .fm-node.drop { cursor: pointer; }
.fm-disc { background: #0A1036; }
.fm-node.dim .fm-disc > *, .fm-node.dim .fm-label { opacity: 0.36; }
.fm-node.dim .fm-disc { box-shadow: 0 0 0 1px rgba(157,180,255,0.16); }
.fm .fm-node:hover { transform: translate(-50%, -50%); }
.fm-disc { display: block; width: 100%; height: 100%; border-radius: 50%; box-shadow: 0 0 0 1px rgba(157,180,255,0.35), 0 0 26px rgba(91,120,255,0.5); transition: transform 0.18s, box-shadow 0.18s; }
.fm-disc.plain { box-shadow: none; }
.fm-node.arc .fm-disc { box-shadow: 0 0 0 3px #8FB4FF, 0 0 26px rgba(92,160,255,0.95), 0 0 80px rgba(75,110,255,0.8); }
.fm-node:not([aria-disabled="true"]):hover .fm-disc, .fm-node.held .fm-disc { transform: scale(1.07); }
.fm-node.held .fm-disc { box-shadow: 0 0 0 4px #0A1036, 0 0 0 7px #fff, 0 0 50px rgba(143,166,255,0.8); }
.fm-node.drop .fm-disc { box-shadow: 0 0 0 4px #0A1036, 0 0 0 7px #48E2A0, 0 0 26px rgba(72,226,160,0.35); }
.fm-node.over .fm-disc { transform: scale(1.13); box-shadow: 0 0 0 4px #0A1036, 0 0 0 8px #48E2A0, 0 0 60px rgba(72,226,160,0.75); }
.fm-node.landed .fm-disc { animation: fm-land 1.1s ease-out 3; }
@keyframes fm-land { 0% { box-shadow: 0 0 0 0 rgba(72,226,160,0.95), 0 0 26px rgba(72,226,160,0.6); } 100% { box-shadow: 0 0 0 34px rgba(72,226,160,0), 0 0 26px rgba(72,226,160,0.2); } }
.fm .fm-node:focus { outline: none; }
.fm .fm-node:focus-visible .fm-disc { outline: 3px solid #fff; outline-offset: 10px; }
.fm-disc img, .fm-coin img { pointer-events: none; -webkit-user-drag: none; }

.fm.wide .fm-node.left::before, .fm.wide .fm-node.right::before { content: ""; position: absolute; top: 50%; width: var(--pill); height: 88%; transform: translateY(-50%); border-radius: 999px; box-sizing: border-box; border: 1px solid rgba(157,180,255,0.2); background: linear-gradient(90deg, rgba(120,146,255,0.05), rgba(120,146,255,0.13)); transition: border-color 0.18s, background 0.18s; }
.fm.wide .fm-node.left::before { right: 0; }
.fm.wide .fm-node.right::before { left: 0; background: linear-gradient(270deg, rgba(120,146,255,0.05), rgba(120,146,255,0.13)); }
.fm.wide .fm-node:not([aria-disabled="true"]):hover::before { border-color: rgba(157,180,255,0.55); background: rgba(120,146,255,0.2); }
.fm.wide .fm-node.held::before { border-color: #fff; }
.fm.wide .fm-node.over::before, .fm.wide .fm-node.drop::before { border-color: #48E2A0; }
.fm.wide .fm-node.dim::before, .fm-node.dim .fm-more { opacity: 0.4; }
.fm-node .fm-disc { position: relative; }
.fm-more { position: absolute; top: 50%; left: calc(var(--pill) - 30px); transform: translateY(-50%); color: #A9B8F5; }
.fm-line-glow { fill: none; stroke-width: 1.7; opacity: 0.8; }
.fm-line-glow .far { stroke-width: 7; opacity: 0.16; }
.fm-line-glow circle { fill: #DCE8FF; stroke: none; filter: drop-shadow(0 0 5px #7FB4FF); }
.fm-label { text-shadow: 0 0 6px #0A1036, 0 0 12px #0A1036; position: absolute; display: flex; flex-direction: column; gap: 2px; white-space: nowrap; line-height: 1.2; }
.fm-node.left .fm-label { right: calc(100% + 16px); top: 50%; transform: translateY(-50%); text-align: right; }
.fm-node.right .fm-label { width: max-content; max-width: 190px; white-space: normal; left: calc(100% + 16px); top: 50%; transform: translateY(-50%); text-align: left; }
.fm-node.below .fm-label { width: max-content; max-width: 87px; white-space: normal; top: calc(100% + 11px); left: 50%; transform: translateX(-50%); text-align: center; align-items: center; }
.fm-node.arc.held .fm-disc, .fm-node.arc.over .fm-disc, .fm .fm-node.arc:hover .fm-disc { transform: scale(1.04); }
.fm-node.arc .fm-label { max-width: 220px; top: calc(100% + 17px); flex-direction: row; gap: 6px; align-items: baseline; }
.fm-label b { font-size: 16.5px; font-weight: 600; }
.fm-label small { font-size: 14px; color: #A9B8F5; font-variant-numeric: tabular-nums; }
.fm:not(.wide) .fm-label b { font-size: 13.5px; }
.fm:not(.wide) .fm-label small { font-size: 12px; }


.fm-coin { position: absolute; left: 0; top: 0; z-index: 5; display: inline-flex; align-items: center; gap: 8px; padding: 6px 14px 6px 7px; border-radius: 999px; background: #fff; color: #0F1B3D; font-size: 15px; font-weight: 600; white-space: nowrap; box-shadow: 0 10px 30px rgba(5,8,30,0.55); cursor: grab; touch-action: none; transition: transform 0.28s cubic-bezier(0.2, 0.9, 0.3, 1.15); }
.fm-coin.up { cursor: grabbing; pointer-events: none; transition: none; box-shadow: 0 18px 40px rgba(5,8,30,0.7); }
.fm.carrying, .fm.carrying * { cursor: grabbing !important; }
.fm-fly { position: absolute; left: 0; top: 0; z-index: 4; width: 30px; height: 30px; border-radius: 50%; offset-rotate: 0deg; box-shadow: 0 0 0 4px rgba(72,226,160,0.35), 0 0 34px rgba(72,226,160,0.95); animation: fm-fly 2s cubic-bezier(0.45, 0.05, 0.55, 0.95) infinite; pointer-events: none; }
@keyframes fm-fly { 0% { offset-distance: 0%; opacity: 0; } 10% { opacity: 1; } 90% { opacity: 1; } 100% { offset-distance: 100%; opacity: 0; } }

.fm-all { width: 100%; height: 100%; box-sizing: border-box; border-radius: 50%; border: 1.5px dashed rgba(157,180,255,0.65); color: #C9D3FF; display: flex; align-items: center; justify-content: center; }
.fm-foot { position: relative; z-index: 2; display: flex; flex-direction: column; gap: 10px; min-height: 92px; justify-content: center; }
.fm-rest { display: flex; flex-direction: column; align-items: center; gap: 12px; }
.fm .fm-rest .fm-go { display: flex; align-items: center; justify-content: center; gap: 9px; min-width: 250px; white-space: nowrap; }

.fm-line { display: flex; align-items: center; gap: 10px; }
.fm-arrow { flex: none; color: #8FA6FF; }
.fm .fm-slot { flex: 1 1 190px; min-width: 0; display: flex; align-items: center; gap: 10px; height: 54px; padding: 0 14px 0 12px; border-radius: 16px; border: 1px solid rgba(157,180,255,0.3); background: rgba(255,255,255,0.07); color: #fff; text-align: left; cursor: pointer; }
.fm .fm-slot:hover { background: rgba(255,255,255,0.12); }
.fm-slot > span:not([aria-hidden]) { flex: 1; min-width: 0; line-height: 1.2; }
.fm-slot small { display: block; font-size: 12px; color: #A9B8F5; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fm-slot b { display: block; font-size: 16px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fm-slot.empty b { color: #C9D3FF; font-weight: 500; }
.fm-slot svg { flex: none; color: #A9B8F5; }
.fm-amount { flex: 1.5 1 270px; min-width: 0; display: flex; align-items: center; gap: 6px; box-sizing: border-box; height: 54px; padding: 0 6px 0 16px; border-radius: 16px; background: #fff; color: #0F1B3D; }
.fm-amount.off { opacity: 0.45; }
.fm-amount.bad { box-shadow: 0 0 0 3px rgba(255,138,138,0.75); }
.fm .fm-amount input, .fm .fm-amount input:focus { flex: 1; width: 60px; min-width: 0; padding: 0; border: none; outline: none; box-shadow: none; background: none; color: #0F1B3D; font-size: 20px; font-weight: 600; font-variant-numeric: tabular-nums; -webkit-user-select: text; user-select: text; }
.fm-amount.bad input { color: #C62828 !important; }
.fm .fm-amount input::placeholder { color: #8A93A8; font-weight: 500; }
.fm .fm-amount button { flex: none; display: inline-flex; align-items: center; gap: 6px; height: 40px; border: none; border-radius: 12px; font-weight: 700; cursor: pointer; }
.fm .fm-amount .max { height: 30px; padding: 0 10px; border-radius: 999px; background: #E8EDFF; color: #2448DD; font-size: 12px; }
.fm .fm-amount .coin { padding: 0 11px; background: #F1F4FF; color: #0F1B3D; font-size: 14.5px; }
.fm .fm-amount .coin:disabled { cursor: default; }
.fm .fm-go { flex: none; height: 54px; padding: 0 28px; border: none; border-radius: 16px; background: #48E2A0; color: #06281B; font-size: 16px; font-weight: 700; cursor: pointer; }
.fm .fm-go:disabled { background: rgba(255,255,255,0.12); color: #8FA0DD; cursor: default; }
.fm-words { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 4px 14px; min-height: 22px; font-size: 14.5px; line-height: 1.45; color: #C9D3FF; text-align: center; }
.fm-words .warn { color: #FFD98A; }
.fm .fm-words button { padding: 2px 4px; border: none; background: none; color: #A9B8F5; font-size: 13.5px; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
.fm:not(.wide) .fm-line { display: grid; grid-template-columns: minmax(0, 1fr) 18px minmax(0, 1fr); gap: 10px 6px; }
.fm:not(.wide) .fm-amount, .fm:not(.wide) .fm-go { grid-column: 1 / -1; }
.fm:not(.wide) .fm-slot { padding: 0 9px; gap: 8px; }
.fm:not(.wide) .fm-slot b { font-size: 14.5px; }

.fm-pick { position: absolute; inset: 0; z-index: 10; display: flex; flex-direction: column; border-radius: inherit; background: linear-gradient(180deg, #111B57 0%, #0A1036 100%); -webkit-user-select: text; user-select: text; }
.fm-pick-head { display: flex; align-items: center; justify-content: space-between; padding: 18px 20px 10px 28px; font-size: 19px; }
.fm .fm-pick-head button { flex: none; width: 36px; height: 36px; padding: 0; display: flex; align-items: center; justify-content: center; border-radius: 50%; border: 1px solid rgba(157,180,255,0.35); background: rgba(255,255,255,0.06); color: #C9D3FF; cursor: pointer; }
.fm-pick-body { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 0 24px 18px; scrollbar-color: rgba(157,180,255,0.4) transparent; }
.fm-pick-body p { margin: 6px 4px 8px; font-size: 13px; color: #A9B8F5; }
.fm-pick-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 8px; margin-bottom: 10px; }
.fm:not(.wide) .fm-pick-grid { grid-template-columns: minmax(0, 1fr); gap: 6px; }
.fm .fm-pick-grid button { display: flex; align-items: center; gap: 11px; min-width: 0; min-height: 52px; padding: 8px 12px; border-radius: 14px; border: 1px solid transparent; background: rgba(255,255,255,0.06); color: #fff; text-align: left; cursor: pointer; }
.fm .fm-pick-grid button:hover { background: rgba(255,255,255,0.13); }
.fm .fm-pick-grid button[aria-pressed="true"] { border-color: #48E2A0; }
.fm-pick-grid button > span:not([aria-hidden]) { flex: 1; min-width: 0; line-height: 1.3; }
.fm-pick-grid button img { flex: none; }
.fm-pick-grid b { display: block; font-size: 14.5px; font-weight: 600; }
.fm-pick-grid small { display: block; font-size: 12.5px; color: #A9B8F5; }
.fm-pick-grid em { flex: none; font-style: normal; font-size: 13.5px; font-weight: 700; color: #7CF2B4; }
.fm.wide .fm-pick.few .fm-pick-body { display: flex; flex-direction: column; justify-content: center; padding-bottom: 54px; }
.fm.wide .fm-pick.few .fm-pick-body > div { flex: none; }
.fm.wide .fm-pick.few .fm-pick-grid { grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 14px; }
.fm.wide .fm-pick.few .fm-pick-grid button { flex-direction: column; justify-content: center; gap: 12px; min-height: 168px; border-radius: 20px; border-color: rgba(157,180,255,0.2); text-align: center; }
.fm.wide .fm-pick.few .fm-pick-grid button[aria-pressed="true"] { border-color: #48E2A0; }
.fm.wide .fm-pick.few .fm-pick-grid button > span:not([aria-hidden]) { flex: none; }
.fm.wide .fm-pick.few .fm-pick-grid b { font-size: 18px; }
.fm.wide .fm-pick.few .fm-pick-foot { text-align: center; }
.fm-pick-head { scroll-margin-top: 76px; }
.fm-pick-foot button { padding: 0; border: none; background: none; color: #9DB4FF; font-size: 13px; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
.fm-status { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 8px 14px; font-size: 15px; color: #fff; }
.fm .fm-status button { height: 36px; padding: 0 16px; border-radius: 999px; border: 1px solid rgba(157,180,255,0.45); background: rgba(255,255,255,0.1); color: #fff; font-size: 14px; font-weight: 600; cursor: pointer; }
.fm .fm-status button.main { background: #48E2A0; border-color: #48E2A0; color: #06281B; }
@media (max-width: 860px) { .fm { padding: 20px 18px 16px; border-radius: 24px; } .fm-stage { margin: 14px -18px 0; } .fm-head { flex-wrap: wrap; } .fm-parts { order: 3; flex: 1 1 100%; display: grid; grid-template-columns: 1fr 1fr; gap: 12px 16px; margin: 0; padding: 14px 0 0; border-left: none; border-top: 1px solid rgba(157,180,255,0.22); } .fm-side { order: 4; flex: 1 1 100%; justify-content: flex-start; text-align: left; } }
@media (prefers-reduced-motion: reduce) { .fm-wire.go, .fm-node.landed .fm-disc { animation: none; } .fm-fly { animation: none; offset-distance: 50%; } .fm-coin { transition: none; } }
`;
