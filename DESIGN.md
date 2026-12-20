---
name: AI 회사
description: 여러 AI 에이전트를 직원으로 두고 회의·결재·보고로 운영하는 Windows 데스크톱 채팅형 작업 도구
colors:
  ground-rail: "#16171a"
  ground-list: "#1c1e22"
  ground-main: "#222428"
  surface-raise: "#2a2d32"
  surface-hover: "#2f3238"
  surface-active: "#373b42"
  surface-input: "#1a1c20"
  line: "#31343a"
  line-strong: "#41454d"
  ink: "#e8e9ec"
  ink-2: "#c3c7ce"
  ink-3: "#a3a8b0"
  action-indigo: "#5662ea"
  action-indigo-hover: "#4954dc"
  action-ink: "#ffffff"
  action-indigo-text: "#9ea6ff"
  status-danger: "#f2716a"
  status-warn: "#e5a640"
  status-ok: "#4fc58d"
  badge-red: "#c93a31"
  staff-chair-violet: "#b996ec"
  staff-claude-clay: "#ea9a70"
  staff-codex-cyan: "#4cc3d6"
  staff-gemini-blue: "#6f9ff5"
  staff-pm-rose: "#e78fb8"
  avatar-ink: "#15171a"
typography:
  doc-title:
    fontFamily: "Segoe UI Variable Text, Segoe UI, Malgun Gothic, Apple SD Gothic Neo, system-ui, sans-serif"
    fontSize: "22px"
    fontWeight: 700
    lineHeight: 1.35
  screen-title:
    fontFamily: "Segoe UI Variable Text, Segoe UI, Malgun Gothic, Apple SD Gothic Neo, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 700
    lineHeight: 1.35
  panel-title:
    fontFamily: "Segoe UI Variable Text, Segoe UI, Malgun Gothic, Apple SD Gothic Neo, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 700
    lineHeight: 1.5
  body:
    fontFamily: "Segoe UI Variable Text, Segoe UI, Malgun Gothic, Apple SD Gothic Neo, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
  reading:
    fontFamily: "Segoe UI Variable Text, Segoe UI, Malgun Gothic, Apple SD Gothic Neo, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.75
  meta:
    fontFamily: "Segoe UI Variable Text, Segoe UI, Malgun Gothic, Apple SD Gothic Neo, system-ui, sans-serif"
    fontSize: "12.5px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Segoe UI Variable Text, Segoe UI, Malgun Gothic, Apple SD Gothic Neo, system-ui, sans-serif"
    fontSize: "11.5px"
    fontWeight: 600
    lineHeight: 1.5
  mono:
    fontFamily: "Cascadia Code, Cascadia Mono, Consolas, D2Coding, monospace"
    fontSize: "12.5px"
    fontWeight: 400
    lineHeight: 1.65
rounded:
  xs: "4px"
  sm: "6px"
  md: "8px"
  lg: "12px"
spacing:
  hair: "2px"
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  xxl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.action-indigo}"
    textColor: "{colors.action-ink}"
    rounded: "{rounded.md}"
    padding: "0 13px"
    height: "34px"
  button-primary-hover:
    backgroundColor: "{colors.action-indigo-hover}"
  button-secondary:
    backgroundColor: "{colors.surface-raise}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "0 13px"
    height: "34px"
  button-secondary-hover:
    backgroundColor: "{colors.surface-hover}"
  button-ghost:
    textColor: "{colors.ink-2}"
    rounded: "{rounded.md}"
    padding: "0 13px"
    height: "34px"
  button-danger:
    backgroundColor: "{colors.surface-raise}"
    textColor: "{colors.status-danger}"
    rounded: "{rounded.md}"
    padding: "0 13px"
    height: "34px"
  button-sm:
    padding: "0 10px"
    height: "28px"
  nav-item:
    textColor: "{colors.ink-2}"
    rounded: "{rounded.md}"
    padding: "8px 10px"
  nav-item-current:
    backgroundColor: "{colors.surface-active}"
    textColor: "{colors.ink}"
  list-row:
    textColor: "{colors.ink-2}"
    rounded: "{rounded.md}"
    padding: "9px 10px"
  list-row-selected:
    backgroundColor: "{colors.surface-active}"
    textColor: "{colors.ink}"
  tag:
    backgroundColor: "{colors.surface-active}"
    textColor: "{colors.ink-2}"
    padding: "3px 8px"
    height: "22px"
  chip:
    textColor: "{colors.ink-2}"
    padding: "0 10px"
    height: "28px"
  chip-pressed:
    backgroundColor: "{colors.surface-active}"
    textColor: "{colors.ink}"
  input:
    backgroundColor: "{colors.surface-input}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "0 11px"
    height: "34px"
  composer:
    backgroundColor: "{colors.surface-input}"
    rounded: "{rounded.lg}"
    padding: "10px 10px 8px 14px"
  task-card:
    backgroundColor: "{colors.ground-main}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "10px 11px"
  panel:
    backgroundColor: "{colors.surface-raise}"
    rounded: "{rounded.lg}"
  avatar:
    backgroundColor: "{colors.surface-active}"
    textColor: "{colors.ink}"
    size: "34px"
  avatar-sm:
    size: "26px"
  badge:
    backgroundColor: "{colors.badge-red}"
    textColor: "{colors.action-ink}"
    height: "20px"
    padding: "0 6px"
---

# Design System: AI 회사

## Overview

**Creative North Star: "The Quiet Back Office"**

A chat app the owner already knows how to read. The structure is the category canon (Discord and the ChatGPT/Claude desktop apps): a dark rail on the left, a list column, a main conversation or document column, and on the meeting screen a status board of equal weight beside the conversation. Nothing in the frame is decorative. Hierarchy comes from three neutral grounds stepping lighter toward the content, one indigo that only ever marks what can be pressed, and a small set of fixed colors that tell the AI staff apart. Everything else is grey text at three strengths.

The owner should know within three seconds where the work stands and whether anything is waiting on them. That is carried by the red approval badge in the rail, the stage line in the meeting header, and the single strongest button on each detail view, not by tiles, charts or hero numbers. Dense rows, small meta lines and tabular numerals do the work; the craft is in alignment, wrapping and contrast, not in ornament.

Dark is the default and light is the same structure with re-tuned values. Korean is the working language: words never break mid-syllable, and the UI chrome speaks in one of three registers (쉬운 말 / 중간 / 회사 용어) that the owner picks, while the agents' own messages are left as written.

**Key Characteristics:**
- Three-column chat-app frame: 228px rail, 220–400px list, fluid main; meeting screen splits conversation and board.
- Three neutral grounds (rail, list, main) plus raise/hover/active surfaces; no shadows.
- One action color (indigo) for pressable things only; status red/amber/green only when they mean something.
- Fixed identity hues per AI agent, kept out of the status hue range.
- Windows UI type stack with Cascadia for code, logs and keys; one 1.75-stroke line icon set.
- Dark default, light twin; three tone registers for chrome text.

## Colors

A cool neutral desk with one indigo for action, three status hues held in reserve, and five agent colors that read as name tags rather than signals.

### Primary
- **Action Indigo** (#5662ea; light #4e5ae8): primary button fill, focus outline, focus ring on inputs and composer, selected task card ring, checked radio card, range and checkbox accent, the brand mark. Hover deepens to #4954dc (light #3f4bd6).
- **Indigo Text** (#9ea6ff; light #3f4bd2): links and text-only buttons such as "되돌리기".
- **Indigo Wash** (rgb(109 120 255 / 0.16); light rgb(78 90 232 / 0.1)): focus halos, selection, checked radio card ground.

### Status
- **Danger Red** (#f2716a; light #b8322a): rejected options, failing log lines, danger approvals, fire events, error staff state. Paired wash 13% (light 9%).
- **Blocked Amber** (#e5a640; light #8f5d07): blocked cards, open issues, risk lines, the decision-call box, waiting staff state. Wash 13% (light 12%).
- **Done Green** (#4fc58d; light #17794a): finished stage pips and lines, the winning option border, passing log lines, live activity dot, working staff state, hire events. Wash 13% (light 10%).
- **Badge Red** (#c93a31, both themes, white numerals): the unread-approval count in the rail only.

### Staff identity
- **Chair Violet** (#b996ec; light #7b4dbb): 의장.
- **Claude Clay** (#ea9a70; light #a9501f): Claude.
- **Codex Cyan** (#4cc3d6; light #0b7482): Codex and any further Codex hire (Codex-2 shares the hue and is told apart by its initials).
- **Gemini Blue** (#6f9ff5; light #2e5fc4): Gemini.
- **PM Rose** (#e78fb8; light #b03b74): PM.
- **Avatar Ink** (#15171a dark; #ffffff light): initials on a filled identity avatar.

### Neutral
- **Rail Ground** (#16171a; light #eceef1): left navigation.
- **List Ground** (#1c1e22; light #f5f6f8): list columns, sub-navigation, the meeting board, the ticket panel, board columns.
- **Main Ground** (#222428; light #ffffff): conversation, documents, detail panes, task cards.
- **Raise** (#2a2d32; light #f4f5f7), **Hover** (#2f3238; light #eceef2), **Active** (#373b42; light #e2e5eb): panels and secondary buttons, hover, then selected/current/pressed.
- **Input Well** (#1a1c20; light #ffffff): inputs, composer, command blocks, the log.
- **Line** (#31343a; light #e1e3e8) and **Strong Line** (#41454d; light #cdd1d8): dividers, then control borders.
- **Ink** (#e8e9ec; light #1b1e23), **Ink 2** (#c3c7ce; light #434953), **Ink 3** (#a3a8b0; light #5c626c): primary text, secondary text, meta and labels.

### Named Rules
**The Pressable Indigo Rule.** Indigo appears only on things the owner can press, focus or has selected. If a surface is indigo and cannot be clicked, it is wrong (the brand mark is the single standing exception).

**The Meaning-Only Status Rule.** Red, amber and green carry danger, blocked and done, nothing else. A neutral tag stays grey; status color is never used to decorate or to brand an agent.

**The Name Tag Rule.** Agent identity hues (violet, clay, cyan, blue, rose) sit outside the status red/amber/green range and appear only on avatars, identity dots and usage bars. Identity follows the agent product, not the seat: two Codex staff share cyan and differ by initials.

**The Light Twin Rule.** Light theme keeps every role and re-tunes values; status and identity text colors are darkened until they hold at least 4.5:1 on their own washes.

## Typography

**UI Font:** Segoe UI Variable Text, falling back to Segoe UI, Malgun Gothic, Apple SD Gothic Neo, system-ui. The app is a Windows desktop tool and speaks in the operating system's own voice; there is no separate display face.
**Mono Font:** Cascadia Code, falling back to Cascadia Mono, Consolas, D2Coding. Used for commands, logs, ticket ids, code spans and keyboard keys.

Base is 14px at 1.5. Weight, not size, separates titles from body: titles are 700, row titles and buttons 600, labels 600 at small sizes, option letters and score totals 800. Numbers in counts and tables use tabular figures.

### Hierarchy
- **Doc title** (700, 22px, 1.35, balanced wrap): report documents.
- **Screen title** (700, 18px, 1.35, balanced wrap): the main header of a screen; settings panes use 20px.
- **Panel title** (700, 15–16px): list headers, ticket and document section heads.
- **Body** (400, 14px, 1.5): messages (max 72ch), rows, controls.
- **Reading** (400, 15px, 1.75, max 68ch): report body text.
- **Meta** (400, 12.5px): sub-lines, times, help text, hints, in Ink 3.
- **Label** (600, 11.5–12px): field labels, list group names, section titles, table headers, in Ink 3, sentence case.
- **Mono** (400, 12.5px, 1.65 in logs; 13px/1.6 in command blocks; 11px in kbd).

### Named Rules
**The Keep-All Rule.** Body text uses `word-break: keep-all` with `overflow-wrap: break-word` so Korean breaks between words; only logs and command blocks break anywhere.

**The Chrome Register Rule.** Interface words carry a `data-t` key with three variants (쉬운 말 / 중간 / 회사 용어; the build defaults to 회사 용어). Where a Korean particle would break across a swap, the key covers the whole sentence, not the noun. Agent messages and documents are never rewritten by tone.

## Layout

The app is a CSS grid filling the viewport with no page scroll: a 228px rail, then each screen defines its own columns (meeting 256px list; approvals 380px; reports 400px; people 220px sub-nav; board fluid with a 320–400px ticket panel). Inside, the meeting work area splits 1.1fr conversation to 1fr board (min 320px) and drops the board below 1180px. Each column scrolls on its own.

Spacing is literal, not tokenized, on a 2/4px base: 2px between list rows, 6–10px inside controls and rows, 12–20px for section gaps and pane padding, 24–32px only around reading documents (max 760px) and approval detail (max 920px). Headers are 14px 20px 12px with a bottom line. Target window width is 1280–1600px.

## Elevation & Depth

Flat. Depth comes from the three grounds and the raise/hover/active steps, with 1px lines where two areas meet. There are no drop shadows. The only `box-shadow` values are rings: a 3px Indigo Wash focus ring on inputs, the composer and the selected task card; a 4px Active ring around the current stage pip; and a 3px green wash around the live activity dot.

### Named Rules
**The Flat Desk Rule.** If something needs to stand forward, step its ground or give it a line; never lift it with a shadow.

## Shapes

Gently rounded rectangles. 8px for buttons, rows, inputs, cards and boxes; 12px for panels, the composer, board columns and the decision box; 6px for tabs and segmented buttons; 4px for code spans, kbd and the focus outline. Tags, chips and badges are full pills; avatars, stage pips and status dots are circles; kind-icons in lists are 30–34px squares at 8–9px. Borders are 1px, Line between areas and Strong Line on controls.

Icons are one inline SVG sprite drawn as 1.75-stroke round-cap lines at 18px (15px small, 13px in tags). No emoji, no glyph icons, no filled icon set.

## Components

### Buttons
Quiet, compact, labeled. 34px high (28px small), 0 13px padding, 8px radius, 600 13px text, optional 15–18px icon and kbd hint.
- **Primary:** Action Indigo fill, white text; hover deepens. One per decision area (결재하기, 승인, 지시 보내기).
- **Secondary:** Raise fill, Strong Line border, Ink text; hover to Hover.
- **Ghost:** transparent, Ink 2; hover to Hover and Ink.
- **Danger:** secondary shape with Danger Red text; hover to the danger wash.
- **Disabled:** 45% opacity, not-allowed cursor. **Focus:** 2px indigo outline, 2px offset.
- **Icon button:** 32px square, Ink 2, hover to Hover.

### Navigation
Rail items are full-width rows (8px 10px, 11px gap, 500 weight, Ink 2) with an 18px icon and an optional badge at the end. Hover steps to Hover; the current screen uses Active ground and Ink, marked with `aria-current="page"`. The rail footer holds segmented controls for tone and theme (pressed segment on Active, 600).

### Lists and rows
Selectable rows (9px 10px, 8px radius) with a 600 title that ellipsizes and a 12.5px Ink 3 sub-line. Selected rows use Active ground. Groups are introduced by an 11.5px 600 Ink 3 label. Danger approvals add a 40% danger-tinted border and a danger kind-icon.

### Tags, chips and dots
Tags are 22px pills (3px 8px, 600 12px) on Active with Ink 2, or on a status wash with the status color, often led by a dot or 13px icon. Filter chips are 28px outlined pills that fill with Active when pressed. Dots are 8px circles in currentColor.

### Inputs and composer
Text inputs and selects: 34px, Input Well, Strong Line border, 8px radius; focus swaps the border to indigo and adds the 3px wash ring. The composer is the same well at 12px radius around an auto-growing textarea, an action row, and a hint line with kbd keys.

### Messages
Avatar column (34px) plus body. Head carries bold name and 12px time. The chair's and the owner's messages sit in a Raise box with a Line border; other agents speak on the bare ground. A three-dot typing indicator blinks and stops under reduced motion.

### Avatars
Circles with initials in 700. Agents fill with their identity hue and Avatar Ink initials: 의 (chair), Cl, Cx, C2, G, P. The owner (나) and unconnected agents stay on Active.

### Signature: Stage line and decision call
The meeting header shows the run as pips joined by 2px lines: done pips fill green with a check, the current pip is an Ink ring with a 4px Active halo and a center dot, future pips are Strong Line rings. When the owner must decide, an amber-bordered 12px box on the amber wash holds the question and the primary button.

### Task card
Main-ground card (10px 11px, 8px radius, Line border) on a List-ground column: mono id, 600 title, tags, a live activity strip on Raise, and a foot of people. Hover strengthens the border; selected adds the indigo border and wash ring; blocked tints the border amber.

## Do's and Don'ts

### Do:
- **Do** keep the three-column chat-app frame (228px rail, list, main) on every screen and let each column scroll on its own.
- **Do** reserve Action Indigo (#5662ea dark, #4e5ae8 light) for things that can be pressed, focused or selected.
- **Do** use red/amber/green only for danger, blocked and done, always on their matching wash.
- **Do** mark each AI agent with its fixed identity hue on avatars, dots and usage bars, and separate same-product staff by initials.
- **Do** set Korean text with `word-break: keep-all` and keep chrome words behind `data-t` keys with all three tone variants.
- **Do** use the 1.75-stroke SVG sprite for every icon and Cascadia for commands, logs, ids and keys.
- **Do** check every light-theme status and identity text color at 4.5:1 or better on its own wash.

### Don't:
- **Don't** build dashboard tile walls, hero metrics or decorative cards; the canon is a chat app, not a dashboard.
- **Don't** add drop shadows; use ground steps, 1px lines and the 3px focus ring.
- **Don't** put an identity hue in the red, amber or green range, or use status colors to brand an agent.
- **Don't** add eyebrow or kicker labels, uppercase tracked captions, emoji or glyph icons.
- **Don't** let tone settings rewrite agent messages or documents, and don't split a tone key inside a sentence where a particle would break.
- **Don't** give more than one button per decision area the primary fill.
