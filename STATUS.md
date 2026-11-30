# Status
**Phase:** 6a and 6b built; their gates wait on Isaac. Phase 7 (AI access on this computer) done
11-23 (D-080). Phase 8 (AI access, hosted) built 11-30 (D-083): its gate passes but for the
deployed `curl`, which waits on Isaac. Beside the phases: light tools (11-17).
**Live:** https://studio-digilight.bobdylan2000.workers.dev (from `main`; `?bench` for the bench).
The foot of the page says which update it is; quote that line when something looks wrong.
## Done
- Phases 0 to 5; True Relief's `pnpm gate:relief`: door 0.78 / 0.87, lintel 0.68 / 0.85, lamps 0.80+.
- Review round 4, audit, Phase 5b, Phase 6a, Phase 6b (D-047 to D-078): see CHANGELOG.md. 11-23:
  every item below driven in Chromium, desktop and phone: all work; 3 fixes (D-079).
- Light tools (D-062 to D-072, `docs/light-tools.md`), expert, off by default: softer shadows, Glow,
  colour filter, patterns, even out, the wall. 171 unit, 54 e2e tests; 196.7 of 250 KB.
## Waiting on Isaac
- **Phase 8 deploy (11-30):** after the PR merges, `docs/phase-8.md` section 10 (Workers Paid, the
  Worker, the key), then "deployed" and its address. Measured Texture stays local (D-083): OK?
- **Light tools (11-17):** Expert controls on. Texture measured, a raking lamp, Shadows high:
  Bounce light, Room light from one side. Finish, with Spotlight: Glow, Glow spread, Glow
  warmth. Colour filter; Pattern and Edit pattern; Even out (Lights). Grain at full (the wall:
  kept, D-073). Each: keep, tune or remove; 10 questions: `docs/light-tools.md` section 6.
- **Versions (11-23, D-078):** the strip under the picture: Keep this version, change the lights,
  keep again; tap a thumbnail to go back, press and hold one to compare; save the project, reopen.
- **Crop (11-18, D-077):** Crop (bottom left of the picture): drag the corners onto a piece
  photographed at an angle, Done; Export; save the project and open it again.
- **Projects (11-14, D-061):** Settings…: Save project, open it again, the recent list; Choose
  photos… under Apply to more photos (ten on the iMac is 6b's gate).
- **Settings window (11-13, D-060):** copy and paste between photos, a preset in one tap, presets
  to a file and back. **6a's gate:** five pieces alike in under 2 minutes (new Spotlight, D-076).
- **Zoom (11-13)** on the iMac and iPhone. **Phase 5 gate:** on the phone, a new piece: flat
  photo, Texture, a handheld side-lit photo. The HEIC file; the bench; notes.
**Run:** `pnpm typecheck && pnpm test`, `pnpm e2e`, `pnpm build && pnpm --filter web size`,
`pnpm gate:relief` (3 min), `pnpm dev`. Never run `playwright install`. Review notes: ArtifactData.
MCP: `claude mcp add digilight -- node <repo>/packages/mcp/src/server.ts`; hosted: `pnpm --filter api dev`.
## Next: new chats on Opus 5.5, repository `yitzhach/digilight` only, one at a time
1. Phase 8's deployed check (**low**), once Isaac says "deployed": the `curl`, CPU numbers into section 7.
2. Light tools: the rest wait on Isaac (T1, T5 photos; T7, T9 his word). Prompt: light-tools.md.
```
Read CLAUDE.md and STATUS.md in yitzhach/digilight, then BUILD.md sections 1 to 4, and do chat
[1 or 2] of STATUS.md's "Next" as BUILD.md section 10 lists it; nothing beyond it. Answers to
"Waiting on Isaac": [each item: worked / notes / "not yet"]. Keep replies brief. Stop at the gate.
```
