# 12: Complete component library

**What to build:** The render supports every component and visual variation the plan requires, so scripts can pick the component that best explains each scene.

**Blocked by:** 11 (Real render and encode)

**Status:** ready-for-agent

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 74-76.

- [ ] Eight components: BarChartComparison, AnimatedLineTrend, PriceDecoyCards, BigNumberCounter, FlowDiagramNodes, SplitVerdict, MythVsFact, TimelineSteps, all using Auto-Fit Text.
- [ ] Safe Icon and Logo Resolver falls back to a default icon for unknown names.
- [ ] Four dark background styles and category palettes.
- [ ] Code-side rules validate the component and data shape proposed for each scene.
- [ ] Snapshot tests per component with short, long, and very long strings, generated and compared only in the Linux container; one fixed reference video for dependency upgrades.
